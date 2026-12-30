# Fees and payments

The office finds everything under **Finance**. Students and parents pay under **Fees**. Each
organization uses its own bank account and its own account at the payment service, so the platform
never holds the money of anyone's students.

## Your first fee

1. Open **Finance**, then **Settings**. Fill in your address and bank account, which students see.
2. Open **Fees** and choose **Add a fee**. Choose the course, then everyone in it or one class.
3. Choose **Every month** or **Once**, the amount and the days to pay.

Everyone who is there gets an invoice within a minute. People who join later get theirs when they
join, and monthly fees come again on the first day of each month in your time zone. Joining in the
middle of a month costs the full month. Use **Take an amount off** to change that for one student.

Nobody gets two invoices for the same fee and month. A changed fee counts for new invoices only. For
anything else, such as books, open the student under **Finance** and choose **Write an invoice**.

## Close lessons until a fee is paid

Each fee has a setting **Lessons**. An unpaid invoice of that fee then closes the lessons of its course
for that student:

| Setting                         | The lessons are closed                                         |
| ------------------------------- | -------------------------------------------------------------- |
| Always open                     | Never. Every fee starts with this                              |
| Closed when the payment is late | From the day after the last day to pay, until it is paid       |
| Closed until this fee is paid   | From the moment the student gets the invoice, until it is paid |

- The student still sees the titles, with a button to pay. The texts, videos and files are closed.
- Assignments, exams, the timetable and online meetings stay open.
- The lessons open by themselves once the whole invoice is paid, credited or cancelled. A bank slip
  counts once you confirm it. A refund that the student has to pay again closes them again.
- A changed setting counts right away, also for invoices that were sent.
- A new student gets the first invoice within a minute, and can read until then.
- Invoices that you write yourself never close anything.

To help one student, open the student under **Finance** and set **More time to pay**. All lessons stay open
until that day.

## Discounts

- **Coupons** take a percentage or an amount off. A student enters the code on an invoice before the
  first payment. Each student can use a coupon once.
- **A scholarship** takes a percentage off every new fee of one student. Set it on the student's page
  under **Finance**.

## Ways to pay

| Way                         | What happens                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| In the office               | You open the invoice and choose **Record a payment**                                             |
| Bank transfer               | The student sends a photo or PDF of the slip. It counts once you confirm the amount that arrived |
| Online, by card or bank app | The student pays on PayHere's page, and the invoice is paid within seconds                       |

One payment can cover several invoices, and an invoice can be paid in parts. Money that no invoice
needs, for example when someone paid twice, waits under **Payments**, **Money not used yet**. Use it for
another invoice or pay it back.

**Print or save as PDF** on an invoice or payment gives the student a copy.

## PayHere

PayHere serves businesses in Sri Lanka and takes LKR and USD here.

1. Sign in at PayHere and open **Integrations**. Add the domain of your site and copy the merchant
   secret.
2. In **Finance**, **Settings**, enter the merchant ID and the secret. Turn on **Test mode** if both are
   from a sandbox account.
3. Pay one small invoice yourself before you tell your students.

PayHere reports each payment to your server, so the server needs an address on the internet with HTTPS.
On `localhost` the payment page opens, but the report never arrives. Close the test mode before you go
live, because test payments mark invoices as paid.

## Reminders and bookkeeping

Students and parents get a message for each new invoice, before and after its last day, and when a payment
arrives. See [Messages](messages.md). **Invoices** and **Payments** can be saved as spreadsheets for a
period of up to a year.

## Refunds and mistakes

- **Refund:** give the money back first, in cash, from your bank or on PayHere's site. Then open the
  payment and choose **Record a refund**. Tick the box if the student still has to pay the invoice.
- **A wrong invoice:** choose **Cancel this invoice**. It keeps its number and stays in the list.
- **A card payment that the bank takes back** is recorded by itself, and the invoice is open again.

Invoices and payments are never deleted, and invoice and receipt numbers have no gaps.

## Who may do what

| Person               | See      | Fees, invoices, payments, refunds | Bank account, tax, PayHere |
| -------------------- | -------- | --------------------------------- | -------------------------- |
| Owner, Administrator | All      | All                               | Yes                        |
| Accountant           | All      | All                               | Yes                        |
| Branch manager       | Branch   | Branch                            | No                         |
| Student              | Own      | Pays                              | No                         |
| Parent               | Children | Pays                              | No                         |
| Everyone else        | No       | No                                | No                         |

A role that is limited to a branch reaches the money of that branch only.

## Not here yet

PayHere doesn't charge a card again each month by itself: students pay each invoice.
