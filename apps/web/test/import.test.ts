import { describe, expect, it } from 'vitest';
import { questionInputSchema } from '@coderog/contracts';
import { importQuestions } from '../src/importQuestions';

describe('Aiken', () => {
  it('reads questions, also without an empty line between them', () => {
    const { questions, problems } = importQuestions(
      'What is 2 + 2?\r\nA. 3\r\nB) 4\r\nANSWER: B\r\nCapital of France?\r\nA. Paris\r\nB. Rome\r\nANSWER: A\r\n',
    );
    expect(problems).toEqual([]);
    expect(questions).toEqual([
      {
        kind: 'single',
        text: 'What is 2 + 2?',
        options: [
          { text: '3', correct: false },
          { text: '4', correct: true },
        ],
      },
      expect.objectContaining({ text: 'Capital of France?' }),
    ]);
  });

  it('says where something is wrong, and still reads the rest', () => {
    const { questions, problems } = importQuestions(
      'One?\nA. a\nB. b\nANSWER: C\n\nTwo?\nA. a\nB. b\nANSWER: A\n\nThree?\nA. a\nANSWER: A',
    );
    expect(questions.map(({ text }) => text)).toEqual(['Two?']);
    expect(problems.map(({ line }) => line)).toEqual([1, 11]);
  });
});

describe('GIFT', () => {
  const one = (text: string) => {
    const { questions, problems } = importQuestions(text);
    expect(problems).toEqual([]);
    expect(questions).toHaveLength(1);
    // What it makes is what the server takes.
    questionInputSchema.parse(questions[0]);
    return questions[0]!;
  };

  it('reads one right answer, with comments and a title', () => {
    expect(
      one(
        '// note\n::Q1:: Who wrote it? {\n =Homer #Yes!\n ~Plato #No\n ~Kant\n ####A Greek poet.}',
      ),
    ).toEqual({
      kind: 'single',
      text: 'Who wrote it?',
      explanation: 'A Greek poet.',
      options: [
        { text: 'Homer', correct: true },
        { text: 'Plato', correct: false },
        { text: 'Kant', correct: false },
      ],
    });
  });

  it('reads several right answers with percentages', () => {
    expect(one('Even? {~%50%2 ~%50%4 ~%-100%5}')).toMatchObject({
      kind: 'multiple',
      partial: true,
      options: [{ correct: true }, { correct: true }, { correct: false }],
    });
  });

  it.each([
    ['The sun is a star.{T}', { kind: 'true_false', correct: true }],
    ['The moon is a star.{FALSE#No}', { kind: 'true_false', correct: false }],
    ['Two plus two? {=4 =four}', { kind: 'short', accepted: ['4', 'four'] }],
    ['Why? {}', { kind: 'essay' }],
    ['Pi? {#3.14:0.01}', { kind: 'numeric', answer: '3.14', tolerance: 0.01 }],
    ['Between? {#1..5}', { kind: 'numeric', answer: '3', tolerance: 2 }],
    ['Year? {#=1822:0 =%50%1822:2}', { kind: 'numeric', answer: '1822', tolerance: 0 }],
    ['Below? {#-3}', { kind: 'numeric', answer: '-3', tolerance: 0 }],
    ['He {=is ~are} here.', { text: 'He _____ here.', kind: 'single' }],
    ['Set \\{1\\=1\\}\\: ok? {T}', { text: 'Set {1=1}: ok?' }],
    ['[html]<b>Bold</b> text? {T}', { text: '<b>Bold</b> text?' }],
  ])('%s', (text, expected) => {
    // There is no browser in this test, so HTML stays as it is.
    globalThis.DOMParser ??= class {
      parseFromString = (body: string) => ({ body: { textContent: body } });
    } as unknown as typeof DOMParser;
    expect(one(text)).toMatchObject(expected);
  });

  it('reads pairs, and choices that fit nowhere', () => {
    expect(one('Match. {=France -> Paris =Italy -> Rome =-> Oslo}')).toMatchObject({
      kind: 'matching',
      pairs: [
        { left: 'France', right: 'Paris' },
        { left: 'Italy', right: 'Rome' },
      ],
      extras: [{ text: 'Oslo' }],
    });
  });

  it('uses the last name of a category as the topic', () => {
    const { questions } = importQuestions(
      '$CATEGORY: $course$/top/Algebra\nOne? {T}\n\n$CATEGORY: $course$/top\n\nTwo? {T}',
    );
    expect(questions.map(({ topic }) => topic)).toEqual(['Algebra', undefined]);
  });

  it('says where something is wrong', () => {
    const { questions, problems } = importQuestions(
      '// first\nGood? {T}\n\n// note\nOnly text\n\nBad {~a ~b}\n\nToo few {=a}{=b}',
    );
    expect(questions).toHaveLength(1);
    expect(problems).toEqual([
      { line: 5, text: 'Only text' },
      { line: 7, text: 'Bad {~a ~b}' },
      { line: 9, text: 'Too few {=a}{=b}' },
    ]);
  });
});
