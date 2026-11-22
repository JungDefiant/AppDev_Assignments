# Learning Practice: Defect Management

## Topics

- Defect identification
- Defect reports
- Severity and priority
- Defect status
- Defect tracking
- Root cause and process improvement

## Learning Objectives

- Identify when an actual result differs from an expected result.
- Distinguish between a product defect, test issue, and requested change.
- Write a clear and reproducible defect report.
- Assign an appropriate severity, priority, and status.
- Track a defect through retesting and closure.
- Identify possible causes and process improvements.

## The Product

The North Vacation Booking application allows users to create and view reservations.

The requirements state:

- A reservation may include 1–12 guests.
- A reservation may last 1–31 nights.
- Check-in must occur before checkout.
- All requested nights must be available.
- A valid reservation includes a one-time $50 cleaning fee.
- Invalid information must produce an error.

During testing, several unexpected results were observed that do not aline with the requirments!!!!. You will investigate and document them using the defect management process.

## Step 1: Classify the Findings

Find the defects in the application that do not match with the above requirments.
For each finding, decide whether it is most likely:

- A product defect
- A problem with the test
- A requested change
- Something that requires more investigation

Explain your decision.

<details>
<summary>Classification table</summary>

| ID | Finding | Classification | Explanation |
| -------| ------- | -------------- | ----------- |
| 001 | Able to book with 13 guests | Product defect | This is a defect because the requirement is that bookings can only be made for 1-12 guests. |
| 002 | No rentals in rental dropdown | Requested change | Populate rentals listing from mock database. |
| 003 | No way of setting check-out date | Product defect | This is a defect because the requirements imply that a check-out date can be specified. |
| 004 | No pricing | Product defect | This is a defect because certain charges are supposed to be applied depending on the requirements, but there are no charges made during the booking. |

</details>

## Step 2: Write a Defect Report

Choose **one product defect** from Step 1 and write a complete defect report.

Include:

- Unique identifier
- Title
- Date reported
- Reporter
- Application or feature
- Test environment
- Steps to reproduce
- Expected result
- Actual result
- Severity
- Priority
- Initial status
- Related requirement
- Supporting evidence that should be attached

Your steps should be detailed enough for another person to reproduce the problem.

<details>
<summary>Defect report template</summary>

| Field                            | Information                                    |
| -------------------------------- | -----------                                    |
| Defect ID                        | 001                                            |
| Title                            | Able to book for more than 12 guests           |
| Date Reported                    | 11/21/2026                                     |
| Reporter                         | Bade Habib                                     |
| Application or Feature           | airbnb-clone-ts                                |
| Test Environment                 | Windows 11/Firefox                             |
| Preconditions                    | Must be on "Add Booking" page                  |
| Steps to Reproduce               | Enter more than 12 guests in the "Number of Guests" field, set a date for the booking, then select "Confirm Booking"                                      |
| Expected Result                  | Booking should not be created and error should appear noting that the number of guests input is too high                                                  |
| Actual Result                    | Booking is confirmed and appears in the list under the Bookings page |
| Severity                         | Medium                                         |   
| Priority                         | High                                           |
| Status                           | Reported                                       |
| Related Requirement or Test Case | "A reservation may include 1–12 guests."       |
| Supporting Evidence              | ![Evidence of Defect 001](evidence_001.png)    |

</details>

## Step 3: Assign Severity and Priority

Assign a severity and priority to each product defect from Step 1.

Use the following levels:

### Severity

- **Critical:** The application or a major feature cannot be used.
- **High:** A major feature does not work correctly.
- **Medium:** A feature works, but it has a significant problem or workaround.
- **Low:** The problem has a small effect on normal use.

### Priority

- **Urgent:** Fix immediately.
- **High:** Fix before the next release.
- **Medium:** Fix when higher-priority work is complete.
- **Low:** The fix may be postponed.

Explain why you selected each severity and priority. Remember that severity describes the defect’s impact, while priority describes how soon it should be fixed.

<details>
<summary>Severity and priority table</summary>

| Defect | Severity | Priority  | Explanation       |
| ------ | -------- | --------  | -----------       |
| 001    | Medium   | High      | I selected medium severity because the defect does not break a major feature of the application or prevent usage, but it is severe enough that it could cause issues. I chose high priority because the defect does not require an immediate fix, but will likely cause real problems if not included as a fix before the next release. |
| 002    | High     | Urgent    | I selected high severity and urgent priority because the lack of actual rentals in the dropdown is fundamental to the flow of the application. A high severity is given because without rentals, a user cannot actually book anything or should not be able to. I gave the urgent priority because this is a fundamental part of the application that needs to be fixed. |
| 003    | High     | High      | I selected high severity because this is a requirement of the application that is not currently met. I rated the defect with a high priority because there is not an immediate need for an fix, since the application can still 'work' with this defect. However, the application will likely require this feature before next release to meet functional requirements. |
| 004    | High     | Urgent    | I selected high severity for this defect because even, though the application works without payment processing, this feature is fundamental to the overall application. I selected urgent severity for this defect because I believe there is a clear and immediate need to fix this issue as a major feature of the application. |

</details>

## What to Submit

1. Create and initialize a GitHub repository.
2. Commit and push your work to the repository.
3. Make sure the repository is public. Private repositories will not receive credit.
4. Submit the URL on canvas

## AI Transparency

AI was used to help create portions of this file and to clean up its writing and formatting.
