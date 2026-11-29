Assumption: E2E = browser-level tests against a stubbed payment provider, with a reset seed of properties and inventory per run.

Search and availability

• Valid trip returns results; zero results shows an empty state, not a blank grid.
• Filters (price, rating, amenities, guests) narrow correctly and survive pagination.
• Sort order is stable and price sorting matches displayed totals.
• Date changes re-run availability instead of showing stale results.
• Sold-out property appears with booking disabled, not hidden.
• Boundary dates: same-day check-in/check-out, 1-night stay, 30-night stay, max-guest occupancy.

Selection and pricing

• Displayed nightly rate × nights + fees + taxes equals the total line.
• Guest count changes price when extra-guest fees apply.
• Currency and locale switch re-renders prices without changing the underlying amount.
• Promo code applies once, cannot be stacked, and rejects expired codes.

Checkout validation

• Required fields block submission and focus the first error.
• Invalid email, expired card date, bad CVC, and card declined each show a distinct message.
• Session timeout mid-checkout returns the guest to checkout with details preserved or clearly lost.
• Back button from payment does not create a half booking.

Payment and confirmation

• Declined card leaves no booking and no inventory hold.
• 3-D Secure challenge completes and confirms; abandonment leaves no booking.
• Double-click and refresh-on-submit create exactly one booking.
• Confirmation shows a reference, dates, guest count and amount that match what was paid.

Inventory and concurrency

• Two sessions booking the last unit: one succeeds, one gets a clear sold-out error.
• Held inventory expires and returns to sale if payment never completes.
• Cancellation frees the dates for a new booking.
• Cancellation after the refund window is refused or charged per policy.

Post-booking

• Booking appears in My trips with correct status and details.
• Email confirmation arrives with the matching reference (mail catch service).
• Cancel, modify dates, and change guest count each update the trip and pricing.
• Past trips show as completed and cannot be cancelled.

Cross-cutting

• Mobile viewport run of the happy path and checkout.
• Keyboard-only booking, visible focus, and announced errors.
• Time zones: dates and deadlines render correctly for a guest in a different zone.
• Logged-out attempt to view a booking prompts sign-in; another user cannot open the reference URL.

Suite hygiene

• Seed via API/database, not UI, before each test.
• Unique guest email and card per run so parallel workers don't collide.
• Tag tests (@smoke, @slow, @payment) so the full flow runs on merge and smoke on PRs.
• Assert on one user-visible outcome per test; keep the happy path as a single test that fails loudly.