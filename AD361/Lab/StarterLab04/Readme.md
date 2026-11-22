# Lab: Test Planning and Defect Management

## Topics

- Test planning
- Test case design
- Test execution
- Defect reporting
- Confirmation testing

## Learning Objectives

- Create a test plan for a small application.
- Define test objectives, scope, risks, and entry and exit criteria.
- Design and execute test cases.
- Compare expected and actual results.
- Write a reproducible defect report.

# Deliverables

## Step 1: Create a Test Plan

Create a brief test plan for the provided Counter application.

Include:

- Test objectives
- What is in and out of scope
- The testing approach
- The test environment and tools
- At least one product risk
- Entry and exit criteria

<details>
<summary>Test Plan</summary>

### Test Objectives
- Verify that the counter renders "Count: 0" on load.
- Verify that the Increment button increases the count by 1 when clicked.
- Verify that the Decrement button decreases the count by 1 when clicked.
- Verify that the Reset button always sets the count to 0.

### Scope

**In Scope**
- Unit testing of App.tsx for state logic, button functionality, and rendering.
- Exploratory testing of application.
- Functional testing of every component.

**Out of Scope**
- Load testing and API testing, due to no backend.
- Mobile-native testing, since there is only a desktop layout.
- Security testing, since there are no security features to test.

### Testing Approach

- **Exploratory testing:** Perform exploratory testing on features within a 1-hour timeboxed session.
- **Unit testing:** Implement unit tests with Vitest and React Testing Library for each component and button handler.
- **Functional testing:** Manually run scripted test cases against a local preview build.

### Test Environment & Tools

- **Test Server:** Local Vite dev server
- **Unit Tests:** Vitest + React Testing Library
- **Defect Tracking:** Markdown files
- **OS/Browsers:** Windows 11, browser (Chrome, Firefox, or Edge)

### Product Risks

| Risk      | Effects   | Impact    | Probability   | Proposed fix          | 
|---        |---        |---        |---            |---                    |
| Reset does not set to 0 | Cannot reset count to 0 | Critical | Low | Create component test for Reset button |
| Decrement button does not reduce count by 1 | Cannot reduce count | Critical | Low | Create unit test for Decrement button |
| Increment button does not increase count by 1 | Cannot increase count | Critical | Low | Create unit test for Increment button |
| Tester cannot build the application in their environment | Tester will not be able to perform testing | Critical | Medium | Provide environment, such as a VM or a computer lab, for testing the application and build the application beforehand to fix any issues that occur |

### Entry & Exit Criteria

#### Entry Criteria

- Test cases are written for testers to execute
- Component and unit tests are written
- Environments are setup and the application is built for all testers
- Test cases are written and approved by manager

#### Exit Criteria

- 100% of all tests are executed
- More than 90% of automated component and unit tests are passing
- All discovered defects are documented
- Test summary created and sent to the manager

#### Defect Management

Defects are logged in a Markdown file in full defect reports.

</details>

## Step 2: Design Test Cases

Create at least four test cases for the application.

For each test case, include:

- Test case ID
- Starting state
- Actions
- Expected result

At least one test case should involve multiple actions in sequence.

<details>
<summary>Test Cases</summary>

*TC-001*
- **Test Case:** Verify count starts at 0.
- **Starting State:** Application has not been opened yet in browser.
- **Actions:**
    1. Start dev server with ```npm run dev```.
    2. Navigate to ```localhost:5173```.
- **Expected Result:** The page loads with ```Count: 0``` displayed near the top.

*TC-002*
- **Test Case:** Verify count increases by 1 when "Increment" button is pressed.
- **Starting State:** Application is open to ```localhost:5173```.
- **Actions:**
    1. Click the "Increment" button.
- **Expected Result:** The page shows ```Count: 1``` displayed near the top.

*TC-003*
- **Test Case:** Verify count decreases by 1 when "Decrement" button is pressed.
- **Starting State:** Application is open to ```localhost:5173```.
- **Actions:**
    1. Click the "Decrement" button.
- **Expected Result:** The page shows ```Count: -1``` displayed near the top.

*TC-004*
- **Test Case:** Verify count resets to 0 when the "Reset" button is pressed.
- **Starting State:** Application is open to ```localhost:5173```.
- **Actions:**
    1. Click the "Increment" button three times.
    2. Verify that the page shows ```Count: 3``` near the top of the page.
    3. Click the "Reset" button.
- **Expected Result:** The page shows ```Count: 0``` displayed near the top.

</details>

## Step 3: Execute the Tests

Run your test cases against the application.

For each test case, record:

- Actual result
- Pass or fail

Repeat any failed test to determine whether the result can be reproduced.

<details>
<summary>Tests Executed</summary>

| ID    | Actual result     | Pass or Fail      |
| ---   | ---               | ---               |
| 001   | The page loads with ```Count: 0``` displayed near the top. | Pass |
| 002   | The page shows ```Count: 1``` displayed near the top. | Pass |
| 003   | The page shows ```Count: 1``` displayed near the top. | Fail |
| 004   | The page shows ```Count: 0``` displayed near the top. | Pass |

</details>

## Step 4: Report a Defect

If you find a defect, create one defect report.

Include:

- Defect ID and title
- Related test case
- Test environment
- Steps to reproduce
- Expected result
- Actual result
- Severity and priority
- Status

If none of your tests fail, state that you did not find a defect and identify the tests you performed.

<details>
<summary>Defect Report</summary>

| Field                            | Information                                    |
| -------------------------------- | -----------                                    |
| Defect ID                        | 001                                            |
| Related test case                | 003                                            |
| Test Environment                 | Windows 11/Firefox                             |
| Steps to Reproduce               | 1. Click the "Decrement" button.               |
| Expected Result                  | The page shows ```Count: -1``` displayed near the top.     |
| Actual Result                    | The page shows ```Count: 1``` displayed near the top.      |
| Severity                         | Critical                                       |   
| Priority                         | Urgent                                         |
| Status                           | In Progress                                    |

</details>

## What to Submit

1. Create and initialize a GitHub repository.
2. Commit and push your work to the repository.
3. Make sure the repository is public. Private repositories will not receive credit.
4. Submit the URL on canvas

## AI Transparency

AI was used to clean up this file.
