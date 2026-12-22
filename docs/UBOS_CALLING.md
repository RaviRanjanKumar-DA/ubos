# Cloud calling with CallerDesk

A customer can call through CallerDesk in two ways. If both are set up, the customer's own account is used.

## 1. The customer's own CallerDesk account

Automation & Apps → Integrations → CallerDesk: auth code, CallerDesk number, then paste the webhook address shown there
in CallerDesk as the call report webhook.

## 2. UBOS Calling: your CallerDesk (partner) account

1. Platform Console → Settings → **UBOS Calling**: paste the CallerDesk auth code and save.
2. Copy the webhook address shown there into CallerDesk as the call report webhook. One address serves every customer.
3. In CallerDesk, get a number (DID) for each customer.
4. Platform Console → Organizations → the customer → **UBOS Calling**: tick it on, enter their number(s) and, if you
   want, talk minutes per month. The customer also needs cloud calling in their licence.
5. Every person who calls needs their mobile number in their user profile: CallerDesk rings it first.

Their Call button then works at once, and calls, missed calls and recordings land on their leads.

- The auth code is encrypted and never shown again, not to the owner and not to customers. The tables are closed to the
  customer side's database role. CallerDesk's error texts are shown only to the owner.
- A call report goes to the customer whose Call button started the call (CallerDesk's `campid`, or the two numbers), or
  whose number was rung. Reports for any other number are not stored, only counted in Settings.
- Minutes: each started minute of an answered call counts, incoming too, per calendar month in India. At the limit
  outgoing calls stop; incoming calls still arrive. CallerDesk's own billing can differ (both legs may be charged).
- IVR menus and the predictive dialer still need the customer's own provider settings.
