# MEXO AI Chat — واجهة العقل المركزي

موقع شات عربي (RTL) بيكلّم «العقل المركزي»: المستخدم بيكتب طلبه، والعقل بيرد بقرار التوجيه —
القسم المسؤول، درجة الدليل، الثقة، الدليل اللي بنى عليه القرار، والـaudit.

**النسخة المنشورة حاليًا على main قد تظل على وضعها التجريبي حتى نشر هذا الفرع.** فرع PR #4 يحتوي الآن كود الباك إند الحقيقي المتصل بـCentralBrain، لكن كود الفرع لا يصبح حيًا على Surge أو Render قبل دمجه ونشر كل خدمة على استضافتها.

- المنشور: <https://mexo-ai-chat.surge.sh>
- العقد اللي الباك إند الحقيقي بيتنفذ منه: [`API-CONTRACT.md`](API-CONTRACT.md)

## التشغيل

```bash
node build.mjs                      # يبني dist/index.html
python3 -m http.server 8000 -d dist # وبعدين افتح http://127.0.0.1:8000
```

`?demo=1` بيبعت رسالة تجريبية لوحده بعد التحميل — أسرع طريقة للتأكد إن كل حاجة شغالة.

## الملفات

| الملف | إيه ده |
|---|---|
| `index.html` | الهيكل: الميتا، الـCSP، الماركب |
| `build.mjs` | يجمّع كل حاجة في `dist/index.html` — ملف واحد، صفر اعتماديات |
| `styles.css` | كل التنسيقات (RTL أولًا) |
| `app.js` | الواجهة: الشات، القائمة، الصور، منتقي المهندس، الميكروفون |
| `mock-backend.js` | الباك إند التجريبي — بيحوّل `window.fetch` ويحقّق نفس العقد |
| `departments.json` | الأقسام الاثناشر وأسماؤها وكلماتها المفتاحية (من `brain/departments/*.json`) |
| `faces.json` + `plex-*.woff2` | خط IBM Plex Sans Arabic: العربي واللاتيني، وزنين |
| `API-CONTRACT.md` | عقد الـAPI — المرجع لأي باك إند حقيقي |
| `.github/workflows/deploy.yml` | workflow نشر على surge مع كل push على `main` |
| `.gitignore` | يتجاهل `node_modules/` و`dist/` و`.surge/` |

> كل الملفات في جذر المستودع ما عدا الـworkflow، اللي في `.github/workflows/`.
> `build.mjs` بيشتغل على الشكل المسطّح زي ما هو، ومفيش أي مسار جوه الكود بيفترض مجلدات.

## البناء

`node build.mjs` بيحوّل الخطوط data URI، يحقن `departments.json` مكان `__DEPTS__`،
ويلزق الستايل والسكربتين جوه `index.html`، ويكتب `dist/index.html`.

**النتيجة لازم تطابق المنشور بالبايت**: ٢٧٩ كيلو · md5 `df5f8bf9f3f93c640d56786fae1e81ef`.

## النشر

`.github/workflows/deploy.yml` بيبني وينشر على surge مع كل push على `main`.
محتاج سيكريتين في Settings ← Secrets and variables ← Actions: `SURGE_LOGIN` (الإيميل)
و`SURGE_TOKEN` (`surge token`).

> **GitHub Actions واقف حاليًا على حساب `MEXO-web`**: الـjob ما بيبدأش، وبيطلع
> «recent account payments have failed or your spending limit needs to be increased».
> ده billing على مستوى الحساب مش مشكلة في الـworkflow. لحد ما يتظبط، النشر بيتم يدوي
> (`node build.mjs` وبعدين `surge ./dist mexo-ai-chat.surge.sh`).

## ربط العقل الحقيقي

الواجهة مش بتعرف حاجة عن العقل: بتكلّم تسع مسارات HTTP بس بشكل JSON واحد موصوف في `API-CONTRACT.md`.
المكان الوحيد اللي بيتغير: `mock-backend.js` (بيتشال) و`API` في `app.js`
(بيتوجّه لأصل السيرفر عن طريق `window.MEXO_API_BASE`).

## الأمان

CSP في `<head>`: `default-src 'self'` · `frame-src 'none'` · `object-src 'none'` · `base-uri 'self'` ·
`form-action 'none'` · `img-src 'self' data:` · `font-src 'self' data:` — مع
`referrer: strict-origin-when-cross-origin` و`robots: noindex, nofollow`. صفر موارد خارجية.
meta CSP مش بتقدر تحدد `frame-ancestors`؛ دي محتاجة سيرفر بيدعم ملف هيدرز (Netlify أو Cloudflare Pages).

## الحالة

- [x] شات كامل: رسائل، مؤشر كتابة، تاريخ محادثات، نسخ، إعادة توليد
- [x] شريط جانبي بتبويبين: الشاتات (بتخصص كل شات) والصور
- [x] منتقي «المهندس المسؤول» — الخيارات من أقسام العقل الاثناشر
- [x] ميكروفون (Web Speech API) مع fallback لو المتصفح مش بيدعم
- [x] عربي RTL أول + تبديل إنجليزي · موبايل من ٣٩٠ بكسل
- [x] كود الباك إند الحقيقي يستدعي CentralBrain ويحمّل قواعد MEXO الرسمية
- [x] محادثات منفصلة لكل ملف متصفح/تليفون مع إثبات جهاز على الخادم
- [ ] نشر هذا الفرع على Surge وربط خدمة Render الحية
- [x] ثلاثة وكلاء جامعيين متخصصين متصلون بمسار الشات؛ العقل المركزي يختار الجامعة أو الجامعات المناسبة ويجمع التحليلات
- [ ] تنفيذ خارجي فعلي من خلال أدوات Blender/Unity/GitHub/الطرفية/فحوص الأمن — غير موصول حتى الآن


## Real CentralBrain connection (deployment required)

- The browser mock is disabled by default; it runs only with `?demo=1`.
- Set `window.MEXO_API_BASE` in `runtime-config.js` to the deployed HTTPS API origin (or keep it empty when a same-origin `/api` reverse proxy is configured).
- Deploy `backend/` with the pinned ENGINEERING-BRAIN-100K source and persistent `/data` storage.
- Configure `MEXO_ACCESS_TOKEN` and the exact `MEXO_ALLOWED_ORIGIN` as hosting secrets/environment variables. The frontend asks for the access token and keeps it only for the current browser session.
- Configure `MEXO_LLM_PROVIDER`, `MEXO_LLM_MODEL`, and the provider API key as hosting secrets to enable model-generated answers. No API key is stored in this repository.
- The CentralBrain routes each request to one or more of three specialist LLM agents (Game Development, Software Engineering, Cybersecurity), and synthesizes cross-university results. These agents currently perform specialist analysis and produce implementation-ready guidance; external filesystem, Blender/Unity, repository, deployment, and security-scan tools are not connected, so `executed` remains false.
- Do not expose the backend publicly without HTTPS, access-token protection, rate limits, and persistent storage.
