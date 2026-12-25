# Statement Sense

Drop in a bank or card statement CSV and get the charges worth a second look: a duplicate, a subscription that quietly went up, an amount that does not fit your own pattern at that merchant. Each finding shows the rows it came from and says why in plain words.

No build step, no dependencies, no server, no network calls. Open `index.html` and choose a file.

## Why

A statement is a list of everything that happened, and almost nobody reads it. The useful questions are narrow and repetitive: did this get charged twice, is this subscription more expensive than it was, is that amount normal for this shop. All three are answerable from the file itself, without a bank connection, an account or an upload.

## What it checks

| Check | What it catches |
| --- | --- |
| Duplicate charge | Same merchant, same amount, within three days |
| Subscription price rise | A merchant charged on a weekly, monthly or yearly cadence three or more times whose latest charge is more than 5% above the first |
| Recurring charge | A weekly, monthly or yearly pattern where the price has not moved, listed with its monthly cost so you can see what is still running |
| Amount outlier | A charge well outside that merchant's own history, using the median and median absolute deviation |
| One-off large charge | A merchant that appears exactly once, for more than twice the 90th percentile of your spending |
| Unmatched credit | Money back from a merchant you also paid, with no charge of a similar size in the 45 days before it |
| Unreadable rows | Rows with no date or no description, counted in the totals but left out of the timing checks |

Nothing here decides that a charge is fraud. A duplicate is often a genuine second purchase; a large charge is often a real purchase. The tool's job is to put the four or five rows worth looking at in front of you, with the reason attached, and to say plainly what it cannot know.

## How it reads a file

Statements disagree with each other, so the reader adapts:

- **Header or no header.** If the first row names columns, those are used. If it does not, the columns are inferred from the shape of the cells: which column parses as dates, which as amounts, which is text.
- **Spending sign.** A file with separate debit and credit columns uses them. A file where every amount is positive and there is no type column is read as all spending. A file with negatives is read as negative = money out. The page says which reading it took.
- **Amounts.** `1,234.56`, `1.234,56`, `(45.00)`, `45.00-`, `₹1,200`, `AED 50.25` are all understood.
- **Dates.** ISO, `25/12/2026`, `03/04/2026`, `12 Dec 2026` and `Dec 12, 2026` are understood. When a file could be day-first or month-first, day-first is chosen only if some date in the file proves it (a day above 12); otherwise month-first is used and the page says so.

## Run it

```
open index.html
```

To see it with a sample statement without exporting anything, open `index.html?sample=1`.

## Tests

```
node tests.js
```

88 assertions across the reader, the detectors and the summary: CSV quoting and escaped quotes, CRLF, header detection, headerless column inference, amount formats, date formats and the day-first decision, merchant normalisation, debit/credit columns, the duplicate window boundary, subscription cadence, price-rise threshold, outlier thresholds, the one-off rule, malformed rows, finding order and the totals.

The tests are automated checks of the code's own behaviour on synthetic statements. They are not user testing, and no one has used this on a real statement yet.

## Layout

```
index.html          the page
styles.css          the styles
app.js              file reading and rendering
core/parse.js       CSV, columns, amounts, dates, merchant keys
core/detect.js      the checks
core/summary.js     totals and top merchants
tests.js            node tests.js
```

## Limits

- It only knows the file you give it. A charge to a merchant you use often, for an amount you normally pay, is invisible to it, however wrong it is.
- It cannot see merchant reputation, your bank's fraud flags, or refunds that have not posted yet.
- Monthly cadence detection assumes a 25 to 35 day gap; weekly or annual subscriptions are not detected.
- Statements that hide the amount inside a single text column, or use a PDF, need to be exported as CSV first.

## How this was made

The code was written by an AI assistant (Claude) working under my direction. I set what the tool should look for and what it should refuse to claim; the assistant wrote the code and the tests. No licence has been added to this repository.
