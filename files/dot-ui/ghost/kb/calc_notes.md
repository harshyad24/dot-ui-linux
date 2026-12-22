# Lumi's notes on LibreOffice Calc (checked on this computer's LibreOffice 26.2)
# Each "## " section is one entry Lumi can look up. "keys:" lists extra words that find it.

## Formula syntax in LibreOffice (not Excel)
keys: separator semicolon comma syntax excel difference formula write sheet reference exclamation
- Arguments are separated by ";" : =IF(B2>100;"big";"small"), =SUMIFS(D:D;A:A;"Tea"). (A comma inside "quoted text" is just text.)
- Another sheet is $Sheet.A1 or $'Sheet name'.A1 — NOT Excel's Sheet!A1 / 'Sheet name'!A1 (that gives #NAME?). Lumi's tools repair the Excel form.
- Whole columns work: SUM(D:D). Open ranges in Lumi's tools ("D2:D") run to the last used row.
- Text in double quotes; "" inside text for a quote. TRUE/FALSE or 1/0.
- Wildcards * and ? work in COUNTIF/SUMIF/MATCH/XLOOKUP criteria: COUNTIF(A:A;"Nachos*").
- Function names are English (SUM, not SUMME) whatever the menu language.

## Array functions do not spill
keys: filter sort unique sequence textsplit vstack hstack take drop spill dynamic array choosecols tocol
FILTER, SORT, SORTBY, UNIQUE, SEQUENCE, RANDARRAY, TEXTSPLIT, VSTACK, HSTACK, TAKE, DROP, CHOOSECOLS, CHOOSEROWS, TOCOL, TOROW, WRAPROWS, WRAPCOLS, EXPAND exist in this LibreOffice,
but a formula written into one cell shows only the FIRST value (no Excel-style spilling).
Use them INSIDE an aggregate: =SUM(FILTER(D2:D99;B2:B99="Pizza")), =COUNTA(UNIQUE(C2:C99)), =MAX(FILTER(...)), =TEXTJOIN(", ";1;UNIQUE(A2:A9)).
For a sorted / filtered / unique LIST use the tools: calc_sort, calc_filter_copy, calc_report (groups), not a bare =SORT().

## Excel functions that LibreOffice does not have
keys: lambda groupby pivotby map reduce byrow bycol scan makearray image stockhistory arraytotext valuetotext trimrange missing not available
- LAMBDA, MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY: none → a helper column (calc_add_column) filled down, then aggregate it.
- GROUPBY, PIVOTBY: none → calc_report (live SUMIFS/COUNTIFS table, optional chart).
- ARRAYTOTEXT / VALUETOTEXT → TEXTJOIN(", ";1;range) / TEXT(value;"0").
- IMAGE, STOCKHISTORY, TRIMRANGE, PY: none.
- Present and the same as Excel: XLOOKUP, XMATCH, LET, IFS, SWITCH, MAXIFS, MINIFS, CONCAT, TEXTJOIN, TEXTBEFORE, TEXTAFTER, IFNA, AGGREGATE, EOMONTH, EDATE, NETWORKDAYS.INTL, DATEDIF, WEEKNUM, ISOWEEKNUM, FORECAST.LINEAR, XIRR, REGEX (LibreOffice extra).

## Lookups: XLOOKUP, INDEX/MATCH, VLOOKUP
keys: lookup find price match vlookup xlookup index fetch get value from table
- =XLOOKUP(A2;$Menu.$A$2:$A$40;$Menu.$C$2:$C$40;"not found") — exact match by default, any column order.
- =INDEX($Menu.$C$2:$C$40;MATCH(A2;$Menu.$A$2:$A$40;0)) — works in every version.
- =VLOOKUP(A2;$Menu.$A$2:$D$40;3;0) — the 4th argument 0 = exact (always give it).
- Lock the table with $ so the formula fills down.

## Conditional sums and counts
keys: sumifs countifs averageifs total per category by item per month criteria condition how many how much
- =SUMIFS(sum_range;crit_range1;crit1;crit_range2;crit2) — e.g. revenue of pizzas on UPI: =SUMIFS($Orders.$L:$L;$Orders.$F:$F;"Pizza";$Orders.$M:$M;"UPI")
- =COUNTIFS(...) count, =AVERAGEIFS(...) average, =MAXIFS / MINIFS.
- Criteria: "Pizza", ">100", "<>"&"" (not empty), ">="&DATE(2026;7;1), "Nachos*" (starts with).
- Many groups at once → calc_report builds the whole table with these formulas and a chart.

## Dates: month, weekday, hour
keys: month monthly weekday day of week date group by month year hour time trend per month
- Month label: =TEXT(A2;"MMM YYYY") → "Jul 2026"; month number =MONTH(A2); year =YEAR(A2).
- Weekday: =TEXT(A2;"DDDD") → "Sunday"; =WEEKDAY(A2;2) (1 = Monday).
- Hour of a time: =HOUR(C2).
- Sum of a month without a helper column: =SUMIFS(L:L;A:A;">="&DATE(2026;7;1);A:A;"<"&DATE(2026;8;1)).
- Month end: =EOMONTH(A2;0). Days between: =DAYS(B2;A2) or =DATEDIF(A2;B2;"d").
- A table per month / quarter / year: calc_report (or calc_stats) with group_by "Date:month" ("Date:quarter", "Date:year") — no helper column; each number is SUMIFS(…;Date;">="&month start;Date;"<"&EDATE(month start;1)).
- Per weekday or hour: add a helper column first (calc_add_column =TEXT([Date];"DDDD") or =HOUR([Time])), then calc_report grouped by it (its numbers appear at Insert).

## Budget vs actual (variance)
keys: budget actual variance over under spend plan forecast difference percent over budget
- Variance = Actual − Budget: =C2-B2 (positive = over budget for costs).
- Variance %: =IFERROR((C2-B2)/B2;0) formatted 0.0%.
- Over budget flag: =IF(C2>B2;"Over";"OK"), then calc_color_rules on that column (Over = red, OK = green),
  or calc_highlight_rows with the condition Actual > Budget to colour whole rows.
- Totals with =SUM, and the total variance from the totals (not the sum of the percentages).

## Percent of total, running total, rank, top N
keys: share percent of total running cumulative rank top bottom best worst largest smallest pareto contribution
- Share: =D2/SUM($D$2:$D$99) formatted 0.0%.
- Running total: =SUM($D$2:D2) filled down.
- Rank: =RANK(D2;$D$2:$D$99;0) (0 = biggest first). calc_report can add a rank column.
- Nth largest: =LARGE($D$2:$D$99;1); its name: =INDEX($A$2:$A$99;MATCH(LARGE($D$2:$D$99;1);$D$2:$D$99;0)).
- Top N list → calc_report sorted by the measure, or calc_sort.

## Café / shop metrics
keys: average order value aov ticket margin gross profit cost food cost attach rate add-on upsell per order basket break-even
- Average order value: revenue ÷ number of orders: =SUM(L2:L9999)/COUNTA(UNIQUE(B2:B9999)) (B = order id).
- Gross margin %: =(Price-Cost)/Price; gross profit = revenue − cost of goods.
- Food cost % = cost of goods ÷ revenue (a café usually aims for 28–35%).
- Add-on attach rate: =COUNTIFS(F:F;"Nachos";H:H;"<>")/COUNTIF(F:F;"Nachos") (H = add-ons column, not empty).
- Which add-on is most popular: calc_stats / calc_report with group_by "Add-ons:each" (each item of the comma list counts once); one add-on: =COUNTIFS(F:F;"Loaded Nachos";J:J;"*Extra Cheese*").
- Items per order: =SUM(J:J)/COUNTA(UNIQUE(B2:B9999)).
- Break-even sales = fixed costs ÷ gross margin %.

## Text clean-up functions
keys: trim clean proper upper lower split text join combine extract left right mid replace substitute regex
- =TRIM(A2) spaces, =CLEAN(A2) hidden characters, =PROPER(A2) Title Case, =UPPER / LOWER.
- Join: =A2&" "&B2 or =TEXTJOIN(" ";1;A2:C2). Split a part: =TEXTBEFORE(A2;" - ") / =TEXTAFTER(A2;" - ").
- =SUBSTITUTE(A2;"Rs";"") ; =REGEX(A2;"[0-9]+") extracts the first number (LibreOffice only).
- Numbers stored as text → calc_clean action "numbers" (or =VALUE(A2)).

## Errors and safe formulas
keys: error #div/0 #n/a #name #value iferror ifna fix broken formula
- #NAME? = unknown function or Excel sheet reference (Sheet!A1) — use $Sheet.A1.
- #DIV/0! → =IFERROR(A2/B2;0). #N/A from a lookup → =IFNA(XLOOKUP(...);"—").
- #VALUE! = text where a number is needed (numbers stored as text: calc_clean).
- Err:508 = brackets don't match; Err:504 = wrong number of arguments.

## Number formats (codes for calc_format number_format)
keys: format currency rupee ₹ inr lakh decimal percent date thousands k million number format code
- Rupees with Indian grouping (₹5,00,000): the tools' money format uses locale en-IN with "[$₹-4009]#,##0"; a plain code shows ₹500,000.
- Two decimals: "#,##0.00". Percent: "0%" or "0.0%" (the cell must hold 0.25 for 25%).
- Thousands as K: '#,##0.0,"K"' → 1,234.6K. Millions: '#,##0.0,,"M"'.
- Dates: "DD/MM/YYYY", "DD MMM YYYY", "MMM YYYY" (month), "DDDD" (weekday name), time "HH:MM".
- Negative in red: "#,##0;[RED]-#,##0".

## Fonts in LibreOffice (Excel font names)
keys: font typeface calibri arial times cambria aptos helvetica segoe verdana family style heading font size
- Excel font names are swapped for installed ones: Calibri → Lato (Carlito if installed), Cambria → Liberation Serif, Arial/Helvetica → Liberation Sans,
  Times New Roman → Liberation Serif, Courier New → Liberation Mono, Aptos/Segoe UI → Lato / Ubuntu Sans. Also installed: Noto Sans, DejaVu Sans, Ubuntu, Space Grotesk.
- calc_format font = a family installed on this computer (it is checked; Excel names are swapped automatically and said so).
- Sizes in points: body 10–11, headings 12–14, a sheet title 16–18.

## Colours for highlighting
keys: colour color highlight fill background text colour palette light dark red green yellow theme
- Every CSS colour name works (lightgray, lightyellow, salmon, navy, darkgreen, lightblue…) and #RRGGBB.
- The short names green, red, yellow, blue, orange, grey, purple, pink, teal are PALE fills for highlighting (readable with black text);
  "dark green", "dark red", "dark blue" for text or strong fills.
- Readable pairs: header #111111 fill + white text; total row lightgray + bold; good = green, bad = red, watch = yellow.

## Charts (calc_chart, calc_report)
keys: chart graph plot bar column line pie donut area scatter trend visual axis
- calc_chart range "A1:B8" (first row headings, first column labels); apart columns: "A1:A8,D1:D8".
- column = compare categories; bar = long names; line = over time (months); pie/donut = share of a whole (≤ 6 slices);
  area = volume over time; scatter = two numbers against each other (price vs units).
- calc_report tables can draw their own chart from the formula cells (chart: true).

## Which Lumi tool for which job
keys: tool which how do make create table report analyse clean column highlight sort filter chart format write
- Look at the data first: calc_profile (every column, problems), calc_stats (numbers over every row).
- A new column computed per row: calc_add_column ("=[Price]*[Qty]" with headings in brackets).
- Totals per group / pivot / ranking / monthly table + chart: calc_report.
- Clean: calc_clean (trim, numbers stored as text, duplicates, blank rows) into a new sheet.
- Colour cells by value: calc_color_rules; colour whole rows by a condition: calc_highlight_rows.
- Sort: calc_sort. Rows that match conditions into a new sheet: calc_filter_copy.
- Fonts, fills, borders, number formats, widths: calc_format. A new table you type in: calc_write. Chart of a range: calc_chart.
- A picture of a table: the picture button (scan).
