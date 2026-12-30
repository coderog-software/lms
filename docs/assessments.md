# Assignments, quizzes and exams

Students find their work under **Tasks**. Teachers set it, mark it and see all grades there and on the
course page.

## Your first assignment

1. Open a course and choose **Add an assignment or quiz**. For one group only, start from the page
   of its class.
2. Write the instructions, add files if you like, and set the points and the last moment to hand in.
3. Publish it.

Students write a text, hand in up to 10 files, or both. Until you mark it and while there is time, they
can take their work back and change it. Work after the last moment is accepted only if you allow it,
and is then marked as late.

## Your first quiz or exam

1. Add it the same way, choose **Quiz or exam**, and add questions.
2. Set a time limit, when it opens and closes, and how many attempts each student has.
3. Publish it.

| Question              | What the student does                                | Who marks it                                                                             |
| --------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| One right answer      | Chooses one option                                   | The system                                                                               |
| Several right answers | Chooses all that are right                           | The system                                                                               |
| True or false         | Chooses one of the two                               | The system                                                                               |
| Short answer          | Writes a word or a few                               | The system, against the answers you accept. Capitals and extra spaces make no difference |
| Number or calculation | Writes a number, such as `3.5`, `3,5` or `7/2`       | The system, with the difference that you allow                                           |
| Matching pairs        | Chooses what belongs to each item                    | The system                                                                               |
| Put in order          | Moves items up and down                              | The system                                                                               |
| Fill in the gaps      | Writes in the gaps of a text, or chooses from a list | The system                                                                               |
| Essay                 | Writes a longer text                                 | You                                                                                      |

You can change the points that the system gave. Once a student has started, you can still correct a
question, and all answers are marked again. Questions can't be added or removed then. If a question
turns out to be wrong, choose **Cancel this question**: everyone gets its points.

Any question can have a picture. Formulas are written in LaTeX: `\( x^2 \)` within a line, or
`$$ x^2 $$` on a line of its own.

### Stop students from copying

- **Random questions.** Choose **Add a section**, put 30 questions in it, and let each student get 10 of
  them. The system chooses when the student starts. In a later attempt, students first get questions
  that they have not seen.
- **Other numbers for each student.** In **Number or calculation**, write
  `How much is [a] times [b]?` with the answer `a * b`, and say between which values `a` and `b` are.
- **Another order.** Mix the questions and options for each student. Questions stay in their section.
- **A code to start.** Tell it only to the students in the room.
- **Note when students leave the page, copy or paste.** Students are told before they start. You see it
  under **Results**. It is a reason to ask, never a proof: a phone call also makes someone leave the
  page, and a second phone on the table is not noticed.
- **Results after it closes.** Otherwise the first student who finishes can tell the others.

### Points

- **For a part of an answer.** For pairs, orders, gaps and several right answers, you can give points for
  each right part.
- **Less for a wrong answer.** Set what it costs in percent. For the common rule of +4 and −1, make
  questions worth 4 points and set 25. A section can have a rule of its own. No answer costs nothing, an
  essay never costs points, and the total never goes below zero.
- **Several attempts.** The best, the last, the first or the average counts.
- **Needed to pass.** Students then see whether they passed.

### Practice

As a **Practice**, a quiz lets students check each answer at once, with the right answer and your
explanation. A checked answer can't be changed any more.

### The question bank

It belongs to a course and keeps questions for later quizzes, with a topic and a difficulty to find
them. A quiz gets its own copy, so changing the bank never changes a quiz.

**Add questions from a file** reads text in the
[GIFT](https://docs.moodle.org/en/GIFT_format) and
[Aiken](https://docs.moodle.org/en/Aiken_format) formats, which Moodle and other systems can save. You
see all questions before they are added. Pictures are not taken over.

[The AI assistant](integrations.md#help-with-quiz-questions) can suggest questions too.

## During the exam

Students see all questions at a glance: which are answered, which are not, and which they want to look at
again. These notes stay on their device. You can also show one question at a time.

Under **Results** you see who is working, and how many questions they have answered.

## After the exam

- **Mark question by question.** Under **Results**, open an essay question to see the answers of all
  students, without names. This is quicker and fairer than marking one student after the other.
- **Statistics** show how the results are spread, and how good each question was. If students who did
  well in the rest got a question wrong, the system asks you to check it. The numbers mean little with
  fewer than 10 students. Only first attempts count.

## When the connection drops

- Each answer stays on the student's device until the server has it. After a lost connection, a closed
  page or a restarted phone, the student opens the exam again on the same device and goes on.
- The time keeps running. It is always measured on the server, so changing the clock of a device
  doesn't help.
- When time is up, the exam is handed in by itself, even if the student is offline. Answers that
  arrive within 30 seconds still count.
- If a student lost time, open their attempt under **Results** and choose **Give more time** or **Give it
  back**.

## Other rules for one student

Someone was ill, or always needs more time? Under **Results**, choose **Other times or attempts** next to
the student. You can set when it opens and closes, the time limit and the number of attempts, also after
the exam has closed for the others.

## Grades

**Grades** on a course or class page shows every student with their result for each task. Parents see
the state and points of their children's tasks, but not the questions or answers.

## Who may do what

| Person                                                     | Set, mark, grades   | Question bank |
| ---------------------------------------------------------- | ------------------- | ------------- |
| Owner, Administrator, Branch manager, Academic coordinator | In their places     | Yes           |
| Teacher or assistant of the course                         | The whole course    | Yes           |
| Teacher or assistant of the class                          | Work for that class | No            |
| Support staff, Accountant                                  | No                  | No            |

## Very large exams

An exam with 10,000 students was tested on one computer with four processor cores, which ran two
application servers, the database and the simulated students together. 95% of requests took under
125 ms, and no answer was lost. The students started within one minute.

Starting is the heaviest moment. When more than 150 students are in a course with an opening time, their
pages open the exam spread over up to one minute. Everyone still gets the full time limit, but a
closing time cuts it off, so close a large exam a few minutes later than the time limit needs.
[Development](development.md#load-test) explains how to run the test yourself.
