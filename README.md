<p align="center">
  <a href="https://grano.website"><img src=".github/assets/banner.png" alt="GRANO. — Every grain counts." width="100%"></a>
</p>

<p align="center">
  <a href="https://grano.website"><b>Open the app → grano.website</b></a>
  &nbsp;·&nbsp;
  <a href="https://ko-fi.com/granoapp">Support on Ko-fi</a>
</p>

<p align="center">
  <img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-000?style=flat-square">
  <img alt="Price: free" src="https://img.shields.io/badge/price-free-000?style=flat-square">
  <img alt="No ads" src="https://img.shields.io/badge/ads-none-000?style=flat-square">
  <img alt="No account" src="https://img.shields.io/badge/account-not%20needed-000?style=flat-square">
  <img alt="PWA" src="https://img.shields.io/badge/install-PWA-000?style=flat-square">
  <img alt="Languages" src="https://img.shields.io/badge/languages-EN%20·%20ES%20·%20FR%20·%20PT%20·%20DE-000?style=flat-square">
</p>

---

## Counting calories shouldn't cost you money, your privacy or your patience.

Most calorie trackers want something from you. A monthly subscription. An account. Your email, your weight, your habits — sold, shared or "used to improve our services". A screen full of ads between you and your lunch.

**GRANO. wants nothing.** It's a calorie counter that runs in your browser, installs on your phone like an app, and keeps your entire diary **on your device**. No sign-up, no paywall, no tracking. Just you, what you ate, and a beautiful way to see it.

You type what you ate the way you'd say it — *"150 g of rice and two fried eggs"* — and GRANO. does the rest. The AI only understands your words; **the calories always come from public nutrition databases**, never from the AI's imagination. Every number can be checked, and every source is cited.

<p align="center">
  <img src=".github/assets/views.gif" alt="The same grains regroup into four views of your day" width="360">
</p>

## Your day, made of grains

Every calorie is a grain. The same particles flow and regroup between four ways of looking at your day — no static charts, no clutter.

<p align="center">
  <img src=".github/assets/views.png" alt="Number, Clock, Balance and Week views" width="100%">
</p>

| View | What it tells you |
|---|---|
| **01 · Number** | How much you have left today, drawn in grains that fill up as you eat. |
| **02 · Clock** | A 24-hour dial: each meal is a cluster at the time you ate it, the inner ring fills towards your goal. |
| **03 · Balance** | The last 28 days against your estimated energy needs, and what that means in kilos. |
| **04 · Week** | Seven columns, one per day, against your daily goal. |

## Everything you need. Nothing you don't.

<p align="center">
  <img src=".github/assets/features.png" alt="AI entry, fasting phases, monthly calendar and donations" width="100%">
</p>

- **✍️ Just type it.** Write meals in plain words, in any of five languages. The AI splits them into foods and grams, and you can check and correct every match before saving.
- **🔎 Millions of products.** Search or scan barcodes from [Open Food Facts](https://world.openfoodfacts.org) (products from 180+ countries), [USDA FoodData Central](https://fdc.nal.usda.gov) and the Spanish food agency AESAN.
- **⏳ Intermittent fasting, explained.** Choose a protocol (from 12:12 to 23:1, or your own), follow a live timer and see which phase your body is in — what happens, what you may notice and when the next phase begins. Written carefully: what isn't proven in humans is said plainly.
- **📅 Your month at a glance.** A calendar marks days under, on or over target, plus completed fasts and your estimated balance.
- **🎯 A goal that fits you.** Your daily target is calculated with the Mifflin-St Jeor equation from your age, height, weight, activity and goal — and you can always set your own.
- **🌍 Five languages.** English, Español, Français, Português and Deutsch, chosen automatically and switchable at any time.
- **📱 Installs like an app.** Add it to your home screen on iPhone or Android. It works offline for everything except lookups.
- **🔒 Private by design.** Your diary lives in your browser's storage. There is no user database because there are no users to store.

## Honest numbers

GRANO. is built on public, citable science. The formulas, data sources and the reasoning behind each fasting phase are documented in [`public/legal/ciencia.html`](public/legal/ciencia.html) (in Spanish) — with references, not slogans.

GRANO. is a general wellness tool, not a medical device. It does not replace advice from a health professional.

## Free. Always.

There are no premium tiers and there never will be. GRANO. is kept alive by people who find it useful. If it helps you, you can buy it a coffee:

<p align="center">
  <a href="https://ko-fi.com/granoapp"><img src="https://img.shields.io/badge/Support%20GRANO.%20on%20Ko--fi-000?style=for-the-badge&logo=kofi&logoColor=white" alt="Support GRANO. on Ko-fi"></a>
</p>

Donations are voluntary and unlock nothing — everyone gets the same app, completely free. GRANO. is not a non-profit: part of each donation goes to its creator, and most of it goes into keeping the app running and making it better.

---

## Under the hood

GRANO. is deliberately small and dependency-free.

| Part | Technology |
|---|---|
| Front end | Plain HTML, CSS and JavaScript — no framework, no build step (`public/`) |
| Visuals | A hand-written particle engine on `<canvas>` (`public/viz.js`) |
| Server | One Cloudflare Worker (`src/worker.js`) serving the site and the `/api/*` endpoints |
| AI | Cloudflare Workers AI by default; Groq or Gemini optional |
| Food data | Open Food Facts, USDA FoodData Central, AESAN |

### Run it yourself

You need Node.js 20 or later and a free Cloudflare account.

```sh
npm install
cp .dev.vars.example .dev.vars   # optional: add your USDA_API_KEY
npx wrangler dev                 # http://localhost:8787
npx wrangler deploy              # deploy to your own Cloudflare account
```

Production keys are stored as secrets (`npx wrangler secret put USDA_API_KEY`), never in the code. A free USDA key is available at [api.data.gov](https://api.data.gov/signup/). More details (in Spanish) in [`LEAME.md`](LEAME.md).

## Contributing

Ideas, bug reports, translations and pull requests are all welcome. Open an [issue](https://github.com/GranoApp/grano/issues) to start a conversation. By contributing you agree that your contribution is published under the same AGPL-3.0-or-later license.

## License

The code is free software under the **GNU Affero General Public License v3.0 or later** ([`LICENSE`](LICENSE)). You may use, study, modify and share it. If you run a modified version as a web service, you must offer its source code to its users under the same license.

**The brand is not covered by the license.** The name "GRANO.", the logo and the grain symbol (`public/icons/`, `public/brand-dots.js` and `.github/assets/`) identify the original project. If you publish a derived version, please use a different name and logo so nobody mistakes it for the official one.

Third-party data, fonts and icons keep their own licenses: see [`CREDITOS.md`](CREDITOS.md). Icons: SunGraphica FREE pack, sungraphica.itch.io.

<p align="center"><br><i>Every grain counts.</i></p>
