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

| Question              | Who marks it                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------- |
| One right answer      | The system                                                                               |
| Several right answers | The system                                                                               |
| True or false         | The system                                                                               |
| Short answer          | The system, against the answers you accept. Capitals and extra spaces make no difference |
| Essay                 | You                                                                                      |

You can change the points that the system gave. Once a student has started, you can still correct a
question, and all answers are marked again. Questions can't be added or removed then.

For an exam that everyone takes at the same time, show results only after it closes. Otherwise the
first student who finishes can tell the others.

**The question bank** of a course keeps questions for later quizzes. A quiz gets its own copy, so
changing the bank never changes a quiz.

## When the connection drops

- Each answer stays on the student's device until the server has it. After a lost connection, a closed
  page or a restarted phone, the student opens the exam again on the same device and goes on.
- The time keeps running. It is always measured on the server, so changing the clock of a device
  doesn't help.
- When time is up, the exam is handed in by itself, even if the student is offline. Answers that
  arrive within 30 seconds still count.
- If a student lost time, open their attempt under **Results** and choose **Give more time** or **Give it
  back**.

A student who missed an exam completely needs a later closing time, or a quiz of their own class.

## Grades

**Grades** on a course or class page shows every student with their best result for each task. Parents see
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
