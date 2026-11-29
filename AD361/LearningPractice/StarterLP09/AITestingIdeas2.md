1. Static analysis — pricing rules ($200/night, $50 cleaning fee once, $25/night per guest over five)

    Action: Review the pricing module and its decision logic against the four pricing requirements before execution.
    Expected: No requirement is missing or duplicated; the cleaning fee is applied once regardless of nights or guests; the guest surcharge is applied per guest above five, per night. Any deviation is logged as a defect.

2. Equivalence partitioning — guest count 1–12; invalid data produces an error

    Action: Submit one reservation for each guest partition: 0 guests, 1 guest, 12 guests, 13 guests.
    Expected: 0 and 13 guests are rejected with a validation error; 1 and 12 guests are accepted and priced correctly (1 guest: $200 × nights + $50; 12 guests: $200 × nights + $50 + 7 × $25 × nights).

3. Boundary value analysis — nights 1–31; check-in before checkout

    Action: Check in Nov 1 / out Nov 1 (0 nights), Nov 1 / Nov 2 (1 night), Nov 1 / Dec 2 (31 nights), Nov 1 / Dec 3 (32 nights).
    Expected: 0 nights rejected as invalid (check-in not before checkout); 1 night accepted at $250; 31 nights accepted at $6,450; 32 nights rejected with an error.

4. Statement and branch coverage — guest surcharge branch

    Action: Run the pricing function with 5 guests for 2 nights, then 6 guests for 2 nights, both over available dates.
    Expected: Every statement executes and both branches of the "guests > 5" condition are taken. 5 guests: $450; 6 guests: $500 (fee applied once, for the one guest above five, on both nights).

5. State table — availability and the checkout day not counted as a reserved night

    Action: Book Nov 10–14. Then request Nov 12–16. Then request Nov 14–16.
    Expected: First booking accepted (4 nights, $850). Second rejected with the unavailable error. Third accepted, since Nov 14 is a checkout day and not a reserved night (2 nights, $450).

Assumption: dates are illustrative and assume a test dataset where Nov 10–14 is free before the first booking.