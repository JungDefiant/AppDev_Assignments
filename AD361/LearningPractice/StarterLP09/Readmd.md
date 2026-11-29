# Learning Practice: Enhancing Testing with Large Language Models

## Topics

- Large language models in software testing
- Human and AI collaboration
- Prompt context and specificity
- AI-assisted test design
- Evaluating AI-generated test ideas
- Hallucinations and unsupported assumptions

## Learning Objectives

- Identify ways an LLM can assist with software testing.
- Compare the results of vague and detailed prompts.
- Provide relevant requirements and context in a prompt.
- Evaluate AI-generated tests for accuracy and usefulness.
- Identify missing requirements, vague results, and unsupported assumptions.
- Use human judgment to improve AI-generated test ideas.

## The Product

You will use an LLM to help design tests for North Vacation Booking.

The application has the following requirements:

- A reservation must be between 1 and 31 nights.
- A reservation must include between 1 and 12 guests.
- The price is $200 per night.
- Each valid reservation includes a one-time $50 cleaning fee.
- Each guest over five costs an additional $25 per night.
- The check-in date must occur before the checkout date.
- The checkout date is not counted as a reserved night.
- All requested nights must be available.
- Invalid booking information produces an error.
- Unavailable dates produce an unavailable error.

You are responsible for reviewing and verifying everything produced by the LLM.

## Step 1: Create Your Own Test Ideas

Before using an LLM, create at least **five test ideas** from the requirements.

Include:

- The requirement being tested
- The input or action
- The expected result

<details>
<summary>Test idea table</summary>

| Requirement | Input or Action | Expected Result |
| ----------- | --------------- | --------------- |
| A reservation must include between 1 and 12 guests. | Input 13 guests and submit the reservation. | Failure. The reservation should not be able to submit 13 guests. |
| A reservation must be between 1 and 31 nights. | Input more than 31 nights for a reservation and submit the reservation. | Failure. The reservation should not be able to submit more than 31 nights. |
| The price is $200 per night. | Input a reservation for 3 guests and 3 nights. | The reservation should cost $600. |
| Each guest over five costs an additional $25 per night. | Input a reservation for 6 guests and 3 nights. | The reservation should cost $675. |
| Invalid booking information produces an error. | Input a reservation for 13 guests and 3 nights. | An error should be thrown and displayed to the user indicating that a reservation cannot have more than 13 guests. |

</details>

## Step 2: Use a General Prompt

Give an LLM the following prompt:

```text
Create tests for a vacation booking application.
```

Save the complete response.

Review the response and identify:

- Test ideas that are useful
- Test ideas that are too vague
- Ideas that are not supported by the requirements
- Important requirements the response missed
- Expected results that are unclear or incomplete

<details>
<summary>Response evaluation table</summary>

| AI-Generated Idea | Useful, Vague, Unsupported, or Incorrect | Explanation |
| ----------------- | ---------------------------------------- | ----------- |
| Valid trip returns results; zero results shows an empty state, not a blank grid. | Vague | This idea feels vague because there is no definition of an empty state, there is little context on what is 'returning a trip'. |
| Boundary dates: same-day check-in/check-out, 1-night stay, 30-night stay, max-guest occupancy. | Useful | This is a useful idea because the idea provide specifics on a requirement for a trip, which can be verified through a test. |
| Displayed nightly rate × nights + fees + taxes equals the total line. | Useful | This is a useful idea because this idea presents an expected result that can be verified. |
| Invalid email, expired card date, bad CVC, and card declined each show a distinct message. | Unsupported | This is an unsupported idea because there are no requirements specified related to payment processing. |

</details>

## Step 3: Create a Contextual Prompt

Write a new prompt that gives the LLM enough information to produce more useful test ideas.

Your prompt must include:

- The role you want the LLM to perform
- A clear testing task
- The North Vacation Booking requirements
- The testing techniques or risks it should consider
- The number of test ideas you want
- The information each test idea should contain
- A direction not to invent unsupported requirements

Your prompt should clearly demonstrate:

- **Mindset:** You remain responsible for the testing decisions.
- **Technique:** Your instructions clearly describe the requested task and output.
- **Context:** You provide the application requirements needed to complete the task.

Save your prompt and the complete response.

## Step 4: Evaluate the Contextual Response

Review the response generated from your contextual prompt.

For each test idea, decide whether to:

- Accept it
- Revise it
- Reject it

Explain your decision.

Check whether:

- The inputs follow the requirements.
- The expected results are specific.
- Pricing calculations are correct.
- Boundary values are correct.
- The test can actually be performed.
- The LLM introduced unsupported assumptions.
- Any requirements are still missing from the tests.

<details>
<summary>AI response review table</summary>

| AI-Generated Idea | Accept, Revise, or Reject | Reason | Required Correction |
| ----------------- | ------------------------- | ------ | ------------------- |
| Static analysis — pricing rules ($200/night, $50 cleaning fee once, $25/night per guest over five) | Accept | The expected results are specific, the idea refers directly to the listed requirements, and the test can be performed. | N/A |
| Equivalence partitioning — guest count 1–12; invalid data produces an error | Revise | The idea specifies checking pricing rules for the guest counts, but this is unrelated to the requirement being tested. | Remove verification of pricing rules from the expected result. |
| Boundary value analysis — nights 1–31; check-in before checkout | Revise | The idea specifies verifying pricing rules for the nights being checked out, but this is unrelated to the requirement being tested. | Remove verification of pricing rules from the expected result. |
| Statement and branch coverage — guest surcharge branch | Accept | The expected results are specific, the idea refers directly to the listed requirements, and the test can be performed. | N/A |
| State table — availability and the checkout day not counted as a reserved night | Accept | The expected results are specific, the idea refers directly to the listed requirements, and the test can be performed. | N/A |

</details>

## Step 5: Compare the Prompts

Compare the results of the general prompt and your contextual prompt.

Include:

- Which prompt produced more useful test ideas
- How adding requirements changed the response
- One weakness found in the general response
- One weakness that remained in the contextual response
- One test idea the LLM suggested that you had not considered
- One test idea you created that the LLM missed

<details>
<summary>Prompt Comparison</summary>

My contextual prompt definitely produced more useful test ideas that were specific to the requirements. The general prompt had no context for what was in the app, so many of the ideas were unrelated or not useful at all. Among the many weaknesses of the general response, the main weakness is that there were no specifications for exepected results and many of the ideas did not have measurable outcomes that could be tested. One weakness of the contextual response was that it kept trying to add a pricing verification into every expected result, despite not testing for pricing rules. A test idea that the LLM suggested which I didn't consider was testing for availability with a state table. In retrospect, the idea makes sense when testing the checkout availability since a state table allows for testing a sequence of events. A test idea that I created which the second LLM missed was testing that an error is thrown when invalid booking is submitted. The first LLM ideas suggested more granular error notifications that will likely not all get used, such as throwing an error for a bad CVC, expired card date, or invalid email, since those are requirements that likely create a security concern.

</details>

## Step 6: Create the Final Test Cases

Using your own ideas and any useful AI suggestions, create at least **five final test cases**.

Every test case must be reviewed and corrected by you.

Include:

- Test case ID
- Requirement being tested
- Preconditions
- Inputs or actions
- Expected result
- Source of the idea

For the source, use one of the following:

- Human-generated
- AI-generated and verified
- AI-generated and revised

<details>
<summary>Final test case table</summary>

| Test Case ID | Requirement | Preconditions | Inputs or Actions | Expected Result | Source |
| ------------ | ----------- | ------------- | ----------------- | --------------- | ------ |
| TC-01        | A reservation must include between 1 and 12 guests.  | The application is deployed and new reservations are being created; one for each partition. All other fields of each reservation are valid. | Submit one reservation for each guest partition: 0 guests, 1 guest, 12 guests, 13 guests. | 0 and 13 guests are rejected with a validation error; 1 and 12 guests are accepted. | AI-generated |
| TC-02        | The price is $200 per night. Each valid reservation includes a one-time $50 cleaning fee. Each guest over five costs an additional $25 per night. | The requirements are written for pricing. | Review the pricing module and its decision logic against the three pricing requirements before execution. | No requirement is missing or duplicated; the cleaning fee is applied once regardless of nights or guests; the guest surcharge is applied per guest above five, per night. Any deviation is logged as a defect. | AI-generated |
| TC-03        | A reservation must be between 1 and 31 nights. | The application is deployed and a new reservation is being created. All other fields have valid inputs. | Input 32 nights for a reservation and submit the reservation. | 32 nights are rejected with a validation error. | Human |
| TC-04        | Invalid booking information produces an error. | The application is deployed and a new reservation is being created. All other fields have valid inputs. | Input a reservation for 13 guests and 3 nights. | An error should be thrown and displayed to the user indicating that a reservation cannot have more than 13 guests. | Human |
| TC-05        | The checkout date is not counted as a reserved night. | The application is deployed and a new reservation is being created for each state. On each reservation, all other fields have valid inputs. | Book Nov 10–14. Then request Nov 12–16. Then request Nov 14–16. | First booking accepted. Second rejected with an unavailable error. Third accepted, since Nov 14 is a checkout day and not a reserved night. | AI-generated |

</details>

## Step 7: Reflect on Human and AI Responsibilities

Answer the following questions:

1. What did the LLM help you complete more quickly?
2. What information did the LLM misunderstand, overlook, or invent?
3. What knowledge did you need to evaluate its response?
4. What could happen if a tester used the response without reviewing it?
5. Which testing decisions should remain the responsibility of the tester?

<details>
<summary>Assignment reflection</summary>

The LLM helped me complete full tests that align with specific techniques more quickly. The LLM would keep adding additional validations not related to the requirement being tested, namely validating the price every time when the pricing wasn't being tested. The knowledge that I needed to evaluate the LLM's response was understanding what each of the testing techniques do and the requirements for the testing. If a tester used a response without reviewing it, they would likely have inaccurate tests, even with a response used from more specific prompt. Certain tests may be 'overkill' for what is being tested; the LLM may add additional validations on each test that aren't actually relevant to the requirement. The testing decisions that should remain the responsibility of the tester are the final designs of the tests themselves and the execution of manual tests.

</details>

## What to Submit

1. Create and initialize a GitHub repository.
2. Commit and push your work to the repository.
3. Make sure the repository is public. Private repositories will not receive credit.
4. Submit the URL on canvas

## AI Transparency

AI was used to help create and clean up this file.
