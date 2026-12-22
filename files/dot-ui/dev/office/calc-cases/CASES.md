# Lumi for Calc — AI task specifications and results

Run 2026-12-20 01:40 · GPT-OSS 20B on this computer · **5 of 8 passed**.

Each case follows the task-spec template: problem statement, user command, AI interpretation, execution, expected result, validation. The datasets and pictures are made up (`data/`, `images/`; rebuild them with `make_data.py` and `make_images.py`). Validation checks the real sheet after Insert, and the expected numbers are worked out from the data, not typed in.

## 12. Café: format the Orders sheet like a pro

**Data:** `cafe.ods` (made-up) · **Result:** ✅ PASS · 50 s

### 1. Problem statement
The Orders export of Basil & Bean Café has a plain header; the owner wants it readable, with Excel habits (Calibri, lightgray).

### 2. User command
> Format the header row of the Orders sheet: Calibri font, bold, lightgray background, a border, and fit the columns.

### 3. AI interpretation
*Expected:*
- Header = row 1 of Orders (A1:L1).
- Calibri is not on this computer → the closest installed font; lightgray is a CSS colour.

*Lumi understood:* Header row formatted with Calibri (Lato), bold, lightgray background, border, and columns fitted.

*Operation chosen:* `calc_format` ✓

### 4. Execution
- **Operation:** Format
- **Logic:** calc_format on Orders.A1:L1: font, bold, background lightgray (#D3D3D3), border, fit.
- **Output location:** Orders sheet, row 1
- *Lumi ran:* Format A1:L1: font Lato, background lightgray, border all, bold, fit columns — `Formatting of A1:L1`

### 5. Expected result
Row 1 bold, Lato (stand-in for Calibri), #D3D3D3 fill, bordered; nothing else changed.


### 6. Validation
- ✅ header is bold with a lightgray fill
- ✅ font is an installed stand-in for Calibri
- ✅ data rows untouched

## 13. Café: sales by category, ranked, with a chart

**Data:** `cafe.ods` (made-up) · **Result:** ✅ PASS · 52 s

### 1. Problem statement
Which food category earns the most over the six months?

### 2. User command
> Make a report of total sales by category, ranked, with a chart.

### 3. AI interpretation
*Expected:*
- Group Orders by Category, measure = sum of Line Total, rank by it.

*Lumi understood:* Total Sales by Category (Ranked) *KPI:* Total sales across all orders = ₹37,02,577. A column-chart has been created on the new “Report” sheet, showing each category’s sales amount. Top: Pizza (₹15,25,617).

*Operation chosen:* `calc_report` ✓

### 4. Execution
- **Operation:** Report (SUMIFS) + rank + chart
- **Logic:** calc_report: table by Category, sum:Line Total, rank, chart.
- **Output location:** New sheet
- *Lumi ran:* New sheet “Report”: 1 headline numbers, table by Category + column chart (live formulas) — `Aggregation — group by Category: sum:Line Total, sorted by sum:Line Total + rank. Formulas like =SUMIFS($'Orders'.$L$2:$L$12633,$'Orders'.$G$2:$G$12633,"="&$A9)`

### 5. Expected result
| Category | Sales | Rank |
|---|---|---|
| Pizza | ₹15,25,617 | 1 |
| Pasta | ₹5,89,070 | 2 |
| … | | |

*What Lumi produced (preview):*

| Category | Sum Line Total | Rank |
|---|---|---|
| Pizza | ₹15,25,617 | 1 |
| Pasta | ₹5,89,070 | 2 |
| Smoothie | ₹4,95,800 | 3 |
| Coffee | ₹4,85,950 | 4 |
| Nachos | ₹3,56,260 | 5 |
| Soft drink | ₹1,46,400 | 6 |
| Tea | ₹1,03,480 | 7 |

*Lumi's own check after Insert:* 16 of 16 formula results match a separate count of the 12,632 rows.

### 6. Validation
- ✅ Pizza total ₹15,25,617 is in the report
- ✅ Tea total ₹1,03,480 is in the report
- ✅ a chart was drawn
- ✅ Pizza is said to be the top

## 14. Café: monthly sales trend

**Data:** `cafe.ods` (made-up) · **Result:** ✅ PASS · 41 s

### 1. Problem statement
Is the café growing month by month?

### 2. User command
> Show total sales per month as a table and a line chart.

### 3. AI interpretation
*Expected:*
- Month from the Date column (a helper column or SUMIFS with dates).
- Sum of Line Total per month, a line chart.

*Lumi understood:* Monthly Sales (₹) A line chart titled “Sum Line Total by Month” has been added to the new sheet Report. It plots the monthly totals from July 2026 to December 2026, showing the upward trend in sales.

*Operation chosen:* `calc_report` ✓

### 4. Execution
- **Operation:** Helper column + report, or SUMIFS by dates
- **Logic:** =TEXT([Date];"MMM YYYY") then calc_report grouped by it, or a SUMIFS table.
- **Output location:** New sheet
- *Lumi ran:* New sheet “Report”: table by Date:month + line chart (live formulas) — `Aggregation — group by Date:month: sum:Line Total. Formulas like =SUMIFS($'Orders'.$L$2:$L$12633,$'Orders'.$B$2:$B$12633,">="&$A6,$'Orders'.$B$2:$B$12633,"<"&EDATE($A6,1))`

### 5. Expected result
| Month | Sales |
|---|---|
| Jul 2026 | ₹4,48,111 |
| … | |
| Dec 2026 | ₹8,28,508 |

*What Lumi produced (preview):*

| Month | Sum Line Total |
|---|---|
| Jul 2026 | ₹4,48,111 |
| Aug 2026 | ₹5,85,888 |
| Sep 2026 | ₹5,57,347 |
| Oct 2026 | ₹6,09,865 |
| Nov 2026 | ₹6,72,858 |
| Dec 2026 | ₹8,28,508 |
| All rows | ₹37,02,577 |

*Lumi's own check after Insert:* 7 of 7 formula results match a separate count of the 12,632 rows.

### 6. Validation
- ✅ July ₹4,48,111 appears
- ✅ December ₹8,28,508 appears
- ✅ a chart was drawn

## 15. Café: budget vs actual with overspend in red

**Data:** `cafe.ods` (made-up) · **Result:** ✅ PASS · 102 s

### 1. Problem statement
The owner wants to see where the café spends more than planned.

### 2. User command
> In the Budget sheet add a Variance column (Actual minus Budget) and a Variance % column, and highlight the rows that are over budget in red.

### 3. AI interpretation
*Expected:*
- Variance = Actual − Budget per row; Variance % = Variance ÷ Budget.
- Rows where Actual > Budget get a red fill.

*Lumi understood:* I added a Variance column (Actual – Budget) and a Variance % column (IFERROR((Actual–Budget)/Budget;0)) to the *Budget* sheet, and I set a rule to colour any row red where the Actual amount exceeds the Budget.

*Operation chosen:* `calc_add_column`, `calc_add_column`, `calc_highlight_rows` ✓

### 4. Execution
- **Operation:** 2 calculated columns + row highlight
- **Logic:** calc_add_column =[Actual]-[Budget]; =IFERROR(([Actual]-[Budget])/[Budget];0); calc_highlight_rows Actual > Budget.
- **Output location:** Budget sheet, columns E–F
- *Lumi ran:* New column “Variance” = =[Actual]-[Budget] (every row) — `Formula =D2-C2, filled down rows 2–49`
- *Lumi ran:* New column “Variance %” = =IFERROR((D2-C2)/C2;0) (every row) — `Formula =IFERROR((D2-C2)/C2;0), filled down rows 2–49`
- *Lumi ran:* Highlight rows in red where Actual > Budget — `Conditional formatting (whole rows) —  $D2>"Budget" on A2:D49`

### 5. Expected result
| Month | Category | Budget | Actual | Variance | Variance % |
|---|---|---|---|---|---|
| Jul 2026 | Ingredients | ₹1,34,000 | ₹1,50,200 | ₹16,200 | 12.1% |

*What Lumi produced (preview):*

| Row | Variance |
|---|---|
| 2 | ₹0 |
| 3 | 0 |
| 4 | 16200 |
| 5 | 8000 |
| 6 | 1800 |

*Lumi's own check after Insert:* 48 rows filled, 0 errors; min -3,000, max 29,100, total 187,300.
*Lumi's own check after Insert:* 48 rows filled, 0 errors; min -0.20, max 0.60, total 1.99.
*Lumi's own check after Insert:* 0 of 48 rows meet the rule and are coloured.

### 6. Validation
- ✅ a Variance column = Actual − Budget on every row
- ✅ a percent column exists
- ✅ over-budget rows have a colour rule

## 16. Café: add-on attach rate (question)

**Data:** `cafe.ods` (made-up) · **Result:** ❌ FAIL · 136 s

### 1. Problem statement
Do nachos customers take add-ons, and which one?

### 2. User command
> What percent of Loaded Nachos lines have at least one add-on, and which nachos add-on is ordered most?

### 3. AI interpretation
*Expected:*
- Lines with Item = Loaded Nachos; Add-ons not empty ÷ all.
- Count each add-on name among nachos lines.

*Lumi understood:* —

*Operation chosen:* none (answer only) ✓

### 4. Execution
- **Operation:** Answer with numbers
- **Logic:** COUNTIFS(Item;"Loaded Nachos";Add-ons;"<>")/COUNTIF(Item;"Loaded Nachos"); COUNTIFS with "*Extra Cheese*".
- **Output location:** Chat answer

### 5. Expected result
About 85.5% (735 of 860); Extra Cheese is the most ordered nachos add-on.

### 6. Validation
- ❌ says about 85%
- ❌ names Extra Cheese

## 17. Café: menu price lookup across sheets

**Data:** `cafe.ods` (made-up) · **Result:** ❌ FAIL · 36 s

### 1. Problem statement
Check every order line against the menu price.

### 2. User command
> Add a column Menu Price to Orders that looks up each item's price in the Menu sheet with XLOOKUP.

### 3. AI interpretation
*Expected:*
- Look up Item in Menu.A, return Menu.C, one per Orders row.

*Lumi understood:* Menu Price column added to Orders, using XLOOKUP on the Item column to fetch the price from the Menu sheet.

*Operation chosen:* `calc_add_column` ✓

### 4. Execution
- **Operation:** Calculated column (cross-sheet lookup)
- **Logic:** calc_add_column =XLOOKUP([Item];$Menu.$A$2:$A$26;$Menu.$C$2:$C$26) (LibreOffice sheet reference, not Menu!A:A).
- **Output location:** Orders, column M
- *Lumi ran:* New column “Menu Price” = =XLOOKUP([Item];Menu.$A$2:$A$1000;Menu.$B$2:$B$1000;"not found") (every row) — `Formula =XLOOKUP(F2;$Menu.$A$2:$A$1000;$Menu.$B$2:$B$1000;"not found"), filled down rows 2–12633`

### 5. Expected result
Menu Price = Unit Price on every row (no #NAME?).

*What Lumi produced (preview):*

| Row | Menu Price |
|---|---|
| 2 | Tea |
| 3 | Tea |
| 4 | Nachos |
| 5 | Pizza |
| 6 | Smoothie |

*Lumi's own check after Insert:* 12,632 rows filled, 0 errors; Pizza 3,109, Coffee 2,362, Smoothie 1,907, Soft drink 1,760, Tea 1,493, Pasta 1,141.

### 6. Validation
- ✅ formula uses a lookup on the Menu sheet
- ❌ Menu Price equals Unit Price on every row

## 18. Café: top 5 items by revenue

**Data:** `cafe.ods` (made-up) · **Result:** ✅ PASS · 52 s

### 1. Problem statement
Which items bring the most money?

### 2. User command
> What are the top 5 items by total sales? Put them in a ranked table with a bar chart.

### 3. AI interpretation
*Expected:*
- Group by Item, sum Line Total, sort descending, keep 5, rank.

*Lumi understood:* Top 5 items by total sales (ranked) A column-bar chart titled “Sum Line Total by Item” has been added to the sheet *Top5Items*, visualising the same totals. Top: Loaded Nachos (₹3,56,260).

*Operation chosen:* `calc_report` ✓

### 4. Execution
- **Operation:** Report (SUMIFS) + rank + chart
- **Logic:** calc_report table by Item, sum:Line Total, top 5, rank, bar chart.
- **Output location:** New sheet
- *Lumi ran:* New sheet “Top5Items”: table by Item + column chart (live formulas) — `Aggregation — group by Item: sum:Line Total, sorted by sum:Line Total + rank. Formulas like =SUMIFS($'Orders'.$L$2:$L$12633,$'Orders'.$F$2:$F$12633,"="&$A6)`

### 5. Expected result
| Item | Sales | Rank |
|---|---|---|
| Loaded Nachos | ₹3,56,260 | 1 |
| Fettuccine Alfredo | ₹3,21,710 | 2 |
| Paneer Tikka Pizza | ₹3,03,639 | 3 |

*What Lumi produced (preview):*

| Item | Sum Line Total | Rank |
|---|---|---|
| Loaded Nachos | ₹3,56,260 | 1 |
| Fettuccine Alfredo | ₹3,21,710 | 2 |
| Paneer Tikka Pizza | ₹3,03,639 | 3 |
| Margherita Pizza | ₹2,89,133 | 4 |
| Farmhouse Pizza | ₹2,76,670 | 5 |
| All rows | ₹37,02,577 |  |

*Lumi's own check after Insert:* 11 of 11 formula results match a separate count of the 12,632 rows.

### 6. Validation
- ✅ Loaded Nachos ₹3,56,260 in the table
- ✅ Paneer Tikka Pizza ₹3,03,639 in the table
- ✅ the answer names Loaded Nachos first

## 19. Café: scan a handwritten supplier bill

**Data:** `cafe-bill.jpg` (made-up) · **Result:** ❌ FAIL · 2 s

### 1. Problem statement
A handwritten supplier bill must become a sheet with working totals.

### 2. User command
> (picture: cafe-bill.jpg) Turn this bill into a sheet.

### 3. AI interpretation
*Expected:*
- No heading row: Item, Amount.
- Subtotal = SUM; GST 5% of the subtotal; Total = Subtotal + GST + delivery.

*Lumi understood:* A table of 9 rows × 2 columns titled “Fresh Farm Supplies - bill 1187”; headings Item, Amount; subtotal, tax, fee and total rows.

*Operation chosen:* `calc_scan_table` ✓

### 4. Execution
- **Operation:** Scan + row roles + formulas
- **Logic:** Row roles from the words; formulas kept only where they give the picture's numbers.
- **Output location:** New sheet
- *Lumi ran:* New sheet “Fresh Farm Supplies - bill 1” from the picture — `Text read on this computer (RapidOCR: 19 pieces, 98% sure on average, page straightened by 1.5°). Rows and columns from where each word sits; numbers stored as numbers with their format; 3 cells become formulas because the picture's arithmetic adds up: Subtotal 10,990.00 = the sum of its 5 lines; GS`

### 5. Expected result
| Item | Amount |
|---|---|
| Milk 24 L | 1,440 |
| … | |
| Subtotal | =SUM(B2:B6) → 10,990 |
| GST 5% | =ROUND(B7*5%;2) → 549.50 |
| Total | =B7+B8+B9 → 11,689.50 |

*What Lumi produced (preview):*

| Item | Amount |
|---|---|
| Milk 24 ( | 1,440.00 |
| Mozzarella 6 kg | 3,300.00 |
| Coffee beans 3 kg | 3,750.00 |
| Tortilla chips 8 kg | 2,080.00 |
| Basil + herbs | 420.00 |
| Subtotal | 10,990.00 |
| GST 5% | 549.50 |

*Lumi's own check after Insert:* 3 of 3 formulas give the picture's own numbers; 6 numbers stored as numbers.

### 6. Validation
- ✅ Subtotal is =SUM(B2:B6) = 10,990
- ✅ Total = 11,689.50
- ❌ first item reads Milk 24 L

