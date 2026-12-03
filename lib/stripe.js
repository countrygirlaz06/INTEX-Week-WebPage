// Online giving through Stripe Checkout (IS 403 external API).
//
// Decision: Stripe's hosted Checkout page, not a card form on our site. The card number goes
// straight to Stripe, so SR&C never sees or stores card details (much less security risk and
// no PCI scope for a small charity), and Stripe handles receipts, Apple/Google Pay and 3-D Secure.
//
// Flow: /donate saves a pledge (status Pending) -> createCheckout() -> visitor pays on
// checkout.stripe.com -> Stripe calls POST /stripe/webhook -> the pledge becomes Received.
// The thank-you page also asks Stripe directly, so it still works if a webhook is delayed.
//
// Settings (Beanstalk environment secrets; never commit them):
//   STRIPE_SECRET_KEY      sk_test_... while testing, sk_live_... only once SR&C owns the account
//   STRIPE_WEBHOOK_SECRET  whsec_... from the webhook endpoint in the Stripe dashboard
// With no STRIPE_SECRET_KEY the site keeps working: pledges are saved and staff follow up by email.
const Stripe = require('stripe');

// The Stripe client, created once on first use and then reused.
let client = null;
// Returns the Stripe client, or null when no secret key is set (online payment turned off).
// Retries failed network calls twice and gives up after 15 seconds.
function stripe() {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim();
  if (!key) return null;
  if (!client) client = new Stripe(key, { maxNetworkRetries: 2, timeout: 15000 });
  return client;
}

// Monthly gifts become a Stripe subscription; one-time gifts a single payment.
// Creates a Stripe Checkout session for the pledge and returns it; the route then redirects the
// visitor to session.url. The pledge's submission key is attached (metadata) so the webhook can
// find the matching pledge. After paying, Stripe sends them to success_url; if they back out,
// to cancel_url.
async function createCheckout({ pledge, submissionKey, designationLabel, baseUrl }) {
  const monthly = pledge.frequency === 'monthly';
  const name = `Gift to Solomon Rise & Care${designationLabel ? ` (${designationLabel})` : ''}`;
  const metadata = { submission_key: submissionKey, designation: pledge.designation || '' };
  return stripe().checkout.sessions.create({
    mode: monthly ? 'subscription' : 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: pledge.amountCents,
        product_data: { name },
        ...(monthly ? { recurring: { interval: 'month' } } : {}),
      },
    }],
    customer_email: pledge.email,
    client_reference_id: submissionKey, // links the Stripe payment back to our pledge row
    metadata,
    ...(monthly ? { subscription_data: { metadata } } : { submit_type: 'donate', payment_intent_data: { metadata } }),
    success_url: `${baseUrl}/donate/received?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${baseUrl}/donate?cancelled=1#give`,
  });
}

// True when Stripe says the money is in (or the first month of a subscription is paid).
const isPaid = (session) => session.status === 'complete' && ['paid', 'no_payment_required'].includes(session.payment_status);

module.exports = { stripe, createCheckout, isPaid };
