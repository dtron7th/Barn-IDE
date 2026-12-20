# Barn IDE credits server

Sells **Barn Agent credits** in the Android app and runs the agent requests people pay for with them.
Firebase Cloud Functions (`functions/index.js`) + RevenueCat + Google Play. 1 credit = 1 US cent of Anthropic cost.

| Google Play product ID | Credits | Price |
|---|---|---|
| `barn_credits_100`  | 100   | $1.99  |
| `barn_credits_275`  | 275   | $4.99  |
| `barn_credits_575`  | 575   | $9.99  |
| `barn_credits_1200` | 1,200 | $19.99 |

Normal mode uses Claude Sonnet 5.5, Ultra uses Claude Opus 5.5 (about twice the credits for the same work).
Prices are in `MODELS` at the top of `functions/index.js`.

## One-time setup

### 1. Firebase (console.firebase.google.com)
1. **Add project** → name it `barn-ide` (or any free ID). Turn Google Analytics off if you like.
2. **Upgrade to Blaze** (bottom left). Cloud Functions need it.
3. **Build › Authentication › Get started › Sign-in method › Anonymous** → Enable.
4. **Build › Firestore Database › Create database** (production mode, a US location).
5. **Project settings › General**: copy the **Project ID** and the **Web API key** (add a Web app if no key shows).

### 2. Deploy the server
Double-click **`Deploy Credits Server.bat`** in the Barn-IDE folder. It signs you in to Firebase, asks for:
- your **Anthropic API key** (the one that pays for credit users' requests)
- a **webhook password**: make up a long random text, and keep it for RevenueCat (step 4)

then deploys. At the end it prints the function URLs. The webhook one ends in `/revenuecat`.

### 3. Google Play Console (play.google.com/console)
1. **Settings › Payments profile**: set it up (bank and tax details).
2. Upload a Barn IDE build that has this version of the app (any build after this commit) to **Closed testing**.
3. **Monetize with Play › Products › In-app products** → create the four products in the table above
   (Product ID exactly as shown, price as shown, then **Activate**).

### 4. RevenueCat (app.revenuecat.com)
1. Create a project → **Add app › Google Play**, package `com.sozinx.barnide`.
2. Connect it to Google Play with a **service account JSON** (RevenueCat's guide walks through it; the same
   service account can be the `PLAY_SERVICE_ACCOUNT_JSON` GitHub secret).
3. **Product catalog › Products**: import the four products. **Offerings**: in the `default` offering add one package per product.
4. **Integrations › Webhooks › Add**: URL = the `/revenuecat` function URL from step 2,
   Authorization header = the webhook password from step 2.
5. **API keys**: copy the **Google Play public SDK key** (starts with `goog_`).

### 5. Switch credits on in the app
Put the three public IDs in **`www/js/config.js`** (Project ID, Web API key, RevenueCat `goog_` key),
then commit and push. The next build has credits turned on.

## Testing purchases
In Play Console › **Settings › License testing**, add your Gmail. Purchases from that account are free test purchases,
and RevenueCat still sends the webhook, so credits are added.

## Where things are kept (Firestore)
- `users/{uid}`: `credits`, `usedTotal`, `boughtTotal`; `users/{uid}/usage`: one row per paid request
- `purchaseEvents/{id}`: every RevenueCat purchase/refund (stops a pack being counted twice)
- `reports`: "Report this reply" messages from the app
Nobody can read or write these from the app; only the server can.
