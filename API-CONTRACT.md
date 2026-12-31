# عقد API — MEXO AI Chat

**الإصدار:** `1.0`
**آخر تحديث:** ٣٠ ديسمبر ٢٠٢٦
**الواجهة:** `app.js` و`index.html` — الباك إند الحقيقي: `backend/server.py` — الباك إند التجريبي للواجهة: `mock-backend.js` — التوثيق: `API-CONTRACT.md` (الملف ده)

---

## ٠) الملف ده لمين

الملف ده مكتوب لللي هيكتب **الباك إند الحقيقي** (اللي بيستورد العقل ويشغّل `CentralBrain.handle()`).
الواجهة في `app.js` **مش بتحتوي منطق العقل**. بتكلم مسارات HTTP موحدة، والباك إند الحقيقي هو اللي يستدعي `CentralBrain`.
أي باك إند بيحقّق العقد ده هيشتغل مع الواجهة **من غير تعديل سطر واحد في الواجهة**.

**الترتيب المقترح للقراءة:** قسم ١ (الأساسيات) ← قسم ٣ (المسارات) ← قسم ٤ (الكيانات) ← قسم ٥ (القواعد) ← قسم ٧ (خريطة العقل الحقيقي).

---

## ١) الأساسيات

| البند | القيمة |
|---|---|
| الشكل | JSON بس، `Content-Type: application/json; charset=utf-8` |
| الترميز | UTF-8. العربي بيتكتب خام مش `\uXXXX`. |
| الأصل (origin) | نفس أصل الصفحة، أو أصل تاني مع CORS. الواجهة بتقرا `window.MEXO_API_BASE` لو موجود. |
| المصادقة | `Authorization: Bearer <MEXO_ACCESS_TOKEN>` مطلوب، ومعاه `X-MEXO-Device-ID` و`X-MEXO-Device-Secret` لكل طلب محمي. التسجيل الأولي للجهاز يستخدم رمز الوصول ومعرّف الجهاز ومفتاحه في جسم الطلب. |
| الوقت | ISO-8601 بتوقيت UTC ومعاه إزاحة: `2026-12-30T13:46:16+00:00` |
| المعرّفات | نصوص **غير شفافة**. الواجهة مبتفكّكهاش ومبتستنتجش منها حاجة. أي صيغة تنفع. |
| الحجم | رسالة ≤ ٤٠٠٠ حرف · مرفقات ≤ ٤ لكل رسالة · صورة ≤ ٨ ميجا · ٤٠٠ رسالة للمحادثة |

### ملاحظة عن `window.MEXO_API_BASE`

لو الصفحة والـAPI على أصلين مختلفين، حط في `index.html` قبل `app.js`:

```html
<script>window.MEXO_API_BASE = "https://api.example.com";</script>
```

ساعتها الواجهة هتبعت كل نداء لـ`https://api.example.com/api/...`، وروابط الصور (`/uploads/...`) هتتقرا من نفس الأصل ده.
من غير المتغيّر ده، كل حاجة على نفس الأصل.

---

## ٢) شكل الأخطاء

أي رد مش 2xx بيرجّع الشكل ده بالحرف:

```json
{
  "error": {
    "code": "empty_message",
    "message_ar": "الرسالة فاضية.",
    "message_en": "message must be a non-empty string.",
    "details": {}
  }
}
```

الواجهة بتعرض `message_ar` أو `message_en` حسب لغة الواجهة في توست (toast) أحمر، ولو مفيش بيرجّع لـ`code`.

| `code` | HTTP | إمتى |
|---|---|---|
| `bad_request` | 400 | JSON مش صحيح، أو نوع حقل غلط |
| `bad_department` | 400 | القسم المختار غير موجود في العقل |
| `empty_message` | 400 | `message` فاضي أو مش نص |
| `message_too_long` | 400 | أطول من ٤٠٠٠ حرف |
| `bad_upload` | 400 | ملف الصورة غير صالح أو تجاوز الحد |\n| `bad_attachments` | 400 | قائمة المرفقات غير صالحة |\n| `attachment_not_found` | 404 | المرفق غير موجود أو لا يخص الجهاز |\n| `unauthorized` | 401 | رمز الوصول غير صحيح |\n| `device_proof_required` / `device_proof_invalid` | 401 | إثبات الجهاز ناقص أو غير صحيح |\n| `auth_not_configured` | 503 | رمز الوصول غير مضبوط على الخادم |\n| `llm_not_configured` | 503 | مزود نموذج الإجابة غير مضبوط |
| `not_found` | 404 | محادثة/مهمة/مسار مش موجود |
| `conversation_full` | 409 | المحادثة وصلت ٤٠٠ رسالة |
| `regenerate_unavailable` | 409 | `regenerate: true` ومفيش رسالة مستخدم قبلها |
| `payload_too_large` | 413 | صورة > ٨ ميجا |
| `unsupported_media_type` | 415 | نوع صورة مش مسموح |
| `rate_limited` | 429 | اختياري |
| `brain_unavailable` | 503 | العقل وقع أو رمى استثناء |\n| `provider_unavailable` | 503 | مزود البحث الخارجي غير متاح |
| `internal` | 500 | أي حاجة تانية |

---

## ٣) المسارات

### نظرة سريعة

| المسار | الغرض | بيستخدمه مين في الواجهة |
|---|---|---|
| `GET /api/health` | حالة الباك إند وإعداداته غير السرية | شريط الحالة تحت في القائمة |
| `GET /api/departments` | الأقسام الاثناشر من العقل المركزي | (متاح) |
| `POST /api/device/register` | تسجيل مساحة الجهاز لأول مرة | تلقائي قبل أول طلب محمي |
| `GET /api/conversations?limit=60` | محادثات الجهاز الحالي فقط | تبويب «الشاتات» |
| `GET /api/conversations/{id}` | محادثة كاملة | فتح محادثة قديمة |
| `DELETE /api/conversations/{id}` | حذف محادثة | زرار الحذف في القائمة |
| `POST /api/chat` | الرسالة والرد | الشات نفسه |
| `POST /api/uploads` | رفع صورة للجهاز الحالي | زرار الصورة |
| `POST /api/search` | بحث Tavily مباشر | متاح للعميل الموثق |
| `GET /api/gallery?limit=60` | صور الجهاز الحالي فقط | تبويب «الصور» |
| `GET /uploads/{file}` | ملف صورة مملوك للجهاز الحالي (يتطلب المصادقة) | شبكة الصور والمعاينة |

**الميكروفون:** التحويل بيحصل في المتصفح (Web Speech API) — صفر اعتماديات وصفر خدمات خارجية. النص بيتحوّل لـ`message` عادي، ومعاه `transcript_provider: "browser"` عشان الباك إند يعرف مصدر النص. لغة التعرّف بتتبع لغة الواجهة (`ar-EG` / `en-US`). لو المتصفح مش بيدعمها، الزرار بيختفي وبيفضل الإدخال بالكتابة — من غير رسالة خطأ.

التبديل لتحويل على السيرفر بعدين = **سطر واحد في الواجهة**: تبعت `transcript_provider: "server"` مع الصوت بدل النص. الشكل المقترح للمسار الاختياري في قسم ٦.

---

### ٣.٠ تسجيل الجهاز والمصادقة

كل متصفح/ملف متصفح ينشئ `device_id` عشوائيًا ومفتاحًا عشوائيًا بطول ٢٥٦ بت ويحفظهما محليًا. قبل أول طلب محمي ترسل الواجهة:

```http
POST /api/device/register
Authorization: Bearer <MEXO_ACCESS_TOKEN>
X-MEXO-Device-ID: d_<32 hex chars>
Content-Type: application/json

{"device_secret":"<64 hex chars>"}
```

الخادم يخزن SHA-256 للمفتاح فقط. بعد التسجيل، كل طلب محمي يرسل الرؤوس الثلاثة: Bearer token ومعرّف الجهاز ومفتاح الجهاز. قوائم المحادثات وفتحها وحذفها والرفع والمعرض وقراءة الصور تُقيّد بمعرّف الجهاز.

**حدود مهمة:** ده فصل لمساحات المتصفحات والأجهزة، وليس حسابات مستخدمين. رمز الوصول مشترك على مستوى الخدمة؛ أي شخص يملكه يستطيع تسجيل جهاز جديد. مسح بيانات الموقع ينشئ مساحة جديدة ولا يستعيد المحادثات القديمة. لا يوجد مزامنة محادثات بين الأجهزة.

### ٣.١ `GET /api/health`

```json
{
  "status": "ok",
  "backend": "brain",
  "central_brain_connected": true,
  "central_brain_mode": "routing_and_answer_generation",
  "department_execution_connected": false,
  "university_agent_runtime_connected": true,
  "university_agents_available": 3,
  "university_agent_mode": "specialist_llm_analysis",
  "university_agent_execution": false,
  "device_proof_required": true,
  "device_workspace_isolation": "per_browser_profile",
  "cross_device_sync": false,
  "contract_version": "1.0",
  "departments": 12,
  "time": "2026-12-30T13:46:00+00:00"
}
```

**قاعدة مهمة:** `backend` هو اللي بيحدد الشريط في القائمة.
- `"mock"` ← الواجهة بتكتب **«باك إند تجريبي · عقد v1.0»** بنقطة برتقالية.
- أي قيمة تانية (مثلًا `"brain"`) ← **«متوصل · عقد v1.0»** بنقطة خضراء.

يعني الباك إند الحقيقي **لازم** يرجّع `"backend": "brain"` (أو أي نص غير `mock`).

---

### ٣.٢ `GET /api/departments`

```json
{
  "count": 12,
  "departments": [
    {
      "key": "error_analysis",
      "name_ar": "قسم تحليل الأخطاء",
      "name_en": "Error Analysis Department",
      "mandate": "تحديد السبب الجذري لخطأ واقع وربطه بدليل، لا تخميناً."
    }
  ]
}
```

الترتيب مفضّل يكون ترتيب العقل (`brain/departments.ORDER`).

---

### ٣.٣ `GET /api/conversations?limit=60`

```json
{
  "count": 2,
  "conversations": [
    {
      "id": "c_20261230134615_414668",
      "title": "في باج في الكود بيعمل crash لما البيانات فاضية",
      "created_at": "2026-12-30T13:46:15+00:00",
      "updated_at": "2026-12-30T13:46:16+00:00",
      "message_count": 2,
      "last_department": "error_analysis",
      "department": {
        "key": "error_analysis",
        "name_ar": "قسم تحليل الأخطاء",
        "name_en": "Error Analysis Department",
        "mandate": "تحديد السبب الجذري لخطأ واقع وربطه بدليل، لا تخميناً."
      }
    }
  ]
}
```

- `department` (أو `null`) هو **تخصص الشات**: القسم اللي العقل رشّحه في آخر رد. الواجهة بترسمه كـbadge على كل محادثة في القائمة، وجنب عنوان الشات فوق.
- `last_department` هو نفس القسم بالـ`key` بس (لو الباك إند بيحب يبعت الاتنين).
- الترتيب: الأحدث `updated_at` الأول. الواجهة مش بترتّب، بتعرض زي ما جه.

---

### ٣.٤ `GET /api/conversations/{id}`

```json
{
  "conversation": {
    "id": "c_20261230134615_414668",
    "title": "في باج في الكود بيعمل crash لما البيانات فاضية",
    "created_at": "2026-12-30T13:46:15+00:00",
    "updated_at": "2026-12-30T13:46:16+00:00",
    "last_department": "error_analysis",
    "messages": [
      { "id": "m_...", "role": "user", "text": "…", "created_at": "…", "attachments": [] },
      { "id": "m_...", "role": "brain", "status": "routed", "text": "…", "brain": { } }
    ]
  }
}
```

- `messages` **مرتّبة زمنيًا تصاعديًا** (الأقدم الأول). الواجهة بترسمها بالترتيب ده زي ما هو.
- مفيش رسالة محادثة مش موجودة ← 404 `not_found`.

---

### ٣.٥ `DELETE /api/conversations/{id}`

```json
{ "deleted": true, "conversation_id": "c_20261230134615_414668" }
```

حذف المحادثة يحذف رسائلها، لكنه لا يحذف ملفات الرفع المستقلة من المعرض؛ المعرض يعرض ملفات الجهاز المرفوعة. حذف ملفات الرفع يحتاج مسار حذف مستقل غير متاح حاليًا.

---

### ٣.٦ `POST /api/chat` — المسار الرئيسي

#### الطلب

```json
{
  "conversation_id": "c_20261230134615_414668",
  "message": "في باج في الكود بيعمل crash لما البيانات فاضية",
  "locale": "ar",
  "attachments": [{ "upload_id": "u_20261230134409_858980" }]
}
```

| الحقل | نوع | إلزامي | ملاحظات |
|---|---|---|---|
| `conversation_id` | string \| null | لا | `null`/غايب = محادثة جديدة، والباك إند ينشئها ويرجّع `id` |
| `message` | string | آه (إلا في `regenerate`) | ≤ ٤٠٠٠ حرف، بعد `trim` مش فاضي |
| `locale` | `"ar"` \| `"en"` | لا | لغة الواجهة وقت الإرسال. الافتراضي `ar`. بتفيد لو حبيت تختار نص الرد |
| `department` | string \| null | لا | `key` قسم اختاره المستخدم من قائمة «المهندس المسؤول». `null`/غايب = العقل يختار |
| `transcript_provider` | `"browser"` \| `"server"` \| null | لا | مصدر النص: `browser` = المستخدم اتكلم والمتصفح حوّله لنص. `null` = كتابة عادية. `server` = محجوز للمرحلة الجاية (صوت خام) |
| `attachments` | array | لا | كل عنصر `{ "upload_id": "…" }`، بحد أقصى ٤ |
| `regenerate` | boolean | لا | `true` = أعد توليد الرد الأخير لنفس آخر رسالة مستخدم |

#### الرد (٢٠٠)

```json
{
  "conversation_id": "c_20261230134615_414668",
  "conversation_title": "في باج في الكود بيعمل crash لما البيانات فاضية",
  "message": {
    "id": "m_20261230134616_4ec871",
    "role": "user",
    "text": "في باج في الكود بيعمل crash لما البيانات فاضية",
    "created_at": "2026-12-30T13:46:16+00:00",
    "locale": "ar",
    "attachments": []
  },
  "reply": {
    "id": "m_20261230134616_a135b6",
    "role": "brain",
    "created_at": "2026-12-30T13:46:16+00:00",
    "status": "routed",
    "text": "الطلب موجّه إلى قسم تحليل الأخطاء التنفيذ داخل الأقسام لسه مش مبني، فالمهمة محفوظة كقرار توجيه.",
    "text_by_locale": {
      "ar": "الطلب موجّه إلى قسم تحليل الأخطاء التنفيذ داخل الأقسام لسه مش مبني، فالمهمة محفوظة كقرار توجيه.",
      "en": "Request routed to Error Analysis Department. Department execution is not built yet, so this is a routing decision only."
    },
    "executed": false,
    "stage": "routing_only",
    "attachments": [],
    "notice_ar": "بيانات تجريبية: منطق التوجيه هنا مبسّط، والعقل الحقيقي لسه مش متوصل.",
    "notice_en": "Demo data: the routing logic here is simplified; the real brain is not connected yet.",
    "brain": {
      "task_id": "T_20261230134616_e0fc10",
      "kind": "single",
      "primary": {
        "key": "error_analysis",
        "name_ar": "قسم تحليل الأخطاء",
        "name_en": "Error Analysis Department",
        "mandate": "تحديد السبب الجذري لخطأ واقع وربطه بدليل، لا تخميناً."
      },
      "score": 6.0,
      "confidence": 0.5,
      "confidence_method": "margin_v1",
      "ranked": [
        {
          "department": {
            "key": "error_analysis",
            "name_ar": "قسم تحليل الأخطاء",
            "name_en": "Error Analysis Department",
            "mandate": "تحديد السبب الجذري لخطأ واقع وربطه بدليل، لا تخميناً."
          },
          "score": 6.0
        },
        {
          "department": {
            "key": "programming",
            "name_ar": "قسم البرمجة",
            "name_en": "Programming Department",
            "mandate": "كتابة وتعديل كود التشغيل: الدوال، الوحدات، المكتبات، وإصلاح عيوب التنفيذ."
          },
          "score": 3.0
        },
        {
          "department": {
            "key": "artificial_intelligence",
            "name_ar": "قسم الذكاء الاصطناعي",
            "name_en": "Artificial Intelligence Department",
            "mandate": "بناء وتقييم أنظمة التعلم والاستدلال: البيانات، النموذج، والقياس."
          },
          "score": 0.0
        },
        {
          "department": {
            "key": "cybersecurity",
            "name_ar": "قسم الأمن السيبراني",
            "name_en": "Cybersecurity Department",
            "mandate": "حماية النظام: الثغرات، المصادقة، التشفير، وسطح الهجوم."
          },
          "score": 0.0
        }
      ],
      "evidence": [
        {
          "term": "باج",
          "weight": 3.0
        },
        {
          "term": "crash",
          "weight": 3.0
        }
      ],
      "consultations": [],
      "steps": [
        {
          "department": {
            "key": "error_analysis",
            "name_ar": "قسم تحليل الأخطاء",
            "name_en": "Error Analysis Department",
            "mandate": "تحديد السبب الجذري لخطأ واقع وربطه بدليل، لا تخميناً."
          },
          "request": "في باج في الكود بيعمل crash لما البيانات فاضية",
          "score": 6.0,
          "depends_on": null,
          "why": [
            "باج",
            "crash"
          ]
        }
      ],
      "invoked": [
        "error_analysis"
      ],
      "not_invoked": [
        "programming",
        "software_architecture",
        "research_development"
      ],
      "rationale": "القسم المسؤول: قسم تحليل الأخطاء بدليل باج(3.0)، crash(3.0). لا توجد مهمة ثانية ولا استشارة مطلوبة.",
      "audit": [
        {
          "ts": "2026-12-30T13:46:16+00:00",
          "actor": "mock.central",
          "action": "request_received",
          "outcome": "ok",
          "detail": {
            "task_id": "T_20261230134616_e0fc10",
            "chars": 46
          }
        },
        {
          "ts": "2026-12-30T13:46:16+00:00",
          "actor": "mock.central",
          "action": "classification",
          "outcome": "ok",
          "detail": {
            "top": "error_analysis",
            "score": 6.0
          }
        },
        {
          "ts": "2026-12-30T13:46:16+00:00",
          "actor": "mock.central",
          "action": "route_decision",
          "outcome": "ok",
          "detail": {
            "kind": "single",
            "primary": "error_analysis",
            "invoked": [
              "error_analysis"
            ]
          }
        }
      ]
    }
  },
  "meta": {
    "mock": true,
    "latency_ms": 855,
    "contract_version": "1.0"
  }
}
```

#### قواعد `POST /api/chat`

1. **الرد لازم يحتوي `reply.brain` كامل** — الواجهة بترسم منه: القسم، درجة الدليل، الثقة، الدليل، الترتيب، الـaudit. أي حقل ناقص = الجزء ده مش هيظهر (الواجهة مش بتخترع قيم).
2. **`reply.status`** واحد من تلاتة بس: `routed` · `refused` · `error`. أي قيمة تانية الواجهة هتعرضها كـ«خطأ».
3. **`reply.text`** هو الجملة الظاهرة. `reply.text_by_locale` اختياري؛ لو موجود الواجهة بتختار لغة الواجهة منه، وإلا بترجع لـ`reply.text`.
4. **`reply.attachments`**: انسخها من رسالة المستخدم. الواجهة بتستخدم وجودها عشان تكتب السطر الصادق «وصلت الصورة… العقل مش بيقرأ الصور دلوقتي». لو مبعتتهاش، السطر مش هيظهر.
5. **`notice_ar` / `notice_en`**: وجودهم بيخلي الواجهة ترسم badge **«بيانات تجريبية»** وتحذير أصفر.
   - الباك إند التجريبي بيحطهم عشان يقول إنه mock.
   - **الباك إند الحقيقي لازم يبعتهم `null`** (أو ميبعتهمش) إلا لو عايز يقول للمستخدم حاجة صريحة.
6. **`reply.executed`** يظل `false`؛ لأن وكلاء الجامعات الثلاثة ينفذون تحليلًا تخصصيًا عبر مزود النموذج فقط، ولا ينفذون أدوات خارجية. `reply.stage` يكون `"specialist_analysis"` عند نجاح التحليل، وتفاصيل النتائج في `reply.universities` وحالة التشغيل في `reply.university_agent_status`.
7. **الترتيب**: رسالة المستخدم بتتسجل الأول، بعدها رد العقل.
8. **`conversation_title`**: ≤ ٦٠ حرف، الواجهة بتحطه في العنوان فوق وفي القائمة.

#### `department` — اختيار المستخدم للمهندس

الواجهة فيها قائمة «المهندس المسؤول» في الشريط الجانبي، وخياراتها **بتتقرا من `GET /api/departments`** (يعني من أقسام العقل نفسها، مش قائمة مكتوبة بالإيد في الواجهة).

- المستخدم يختار قسم ← كل رسالة بعد كده بتبعت `"department": "<key>"`.
- المستخدم يختار «تلقائي» ← الحقل بيتبعت `null`، والعقل يختار عادي.
- الباك إند الحقيقي يفرض الاختيار صراحةً على `brain.primary`، ويسجل `selected_by_user: true` وسطرًا مستقلًا في سجل المهمة.
- ترتيب `brain.ranked` يظل يعرض تقييم المصنف الأصلي؛ الاختيار اليدوي لا يغيّر درجات المصنف ولا يدّعي أن العقل هو من اختار القسم.
- عند اختيار «تلقائي» (القيمة `null`) يظل قرار العقل الأصلي كما هو.

`key` غير موجود ← ٤٠٠ `bad_department`.

```json
{
  "message": "عايز أعمل لعبة موبايل",
  "locale": "ar",
  "department": "game_development",
  "attachments": []
}
```

#### `regenerate: true`

- بياخد **آخر رسالة مستخدم** في المحادثة، يشيل الرد الأخير لو موجود، ويولّد رد جديد.
- نفس شكل الرد بالظبط (فيه `reply` و`message`).
- لو مفيش رسالة مستخدم ← ٤٠٩ `nothing_to_regenerate`.

---

### ٣.٧ `POST /api/uploads`

الطلب JSON (base64، مش multipart):

```json
{
  "filename": "screenshot.png",
  "mime": "image/png",
  "data_base64": "iVBORw0KGgoAAAANSUhEUg..."
}
```

الأنواع المسموحة: `image/png` · `image/jpeg` · `image/webp` · `image/gif`. الحد ٨ ميجا بعد فك الترميز.

الرد (٢٠١):

```json
{
  "upload": {
    "id": "u_20261230134409_858980",
    "url": "/uploads/u_20261230134409_858980.png",
    "filename": "screenshot.png",
    "mime": "image/png",
    "bytes": 3811,
    "created_at": "2026-12-30T13:44:09+00:00"
  }
}
```

`url` نسبي (بيتقرا من أصل الـAPI). طلب الصورة نفسه يتطلب Bearer token وإثبات الجهاز.

---

### ٣.٨ `GET /api/gallery?limit=60`

```json
{
  "count": 1,
  "images": [
    {
      "id": "u_20261230134409_858980",
      "url": "/uploads/u_20261230134409_858980.png",
      "filename": "screenshot.png",
      "mime": "image/png",
      "bytes": 3811,
      "created_at": "2026-12-30T13:44:09+00:00"
    }
  ]
}
```

- المعرض يعرض ملفات الرفع المسجلة للجهاز، سواء أُرفقت برسالة أم لا.\n- كل عنصر حاليًا يحتوي `id`, `filename`, `mime`, `bytes`, `url`, `created_at` فقط؛ لا توجد بيانات ربط بالمحادثة في استجابة المعرض.
- الأحدث الأول. لا تُعرض بيانات محادثة أو قسم على عنصر الصورة في العقد الحالي.

---

### ٣.٩ `GET /uploads/{file}`

بيرجّع الصورة نفسها بـ`Content-Type` الصح. الواجهة تحمّله بطلب `fetch` موثّق ثم تعرضه مؤقتًا؛ طلب مباشر غير موثّق لا يعمل.

---

## ٤) الكيانات

```ts
type DepartmentRef = {
  key: string;        // "error_analysis"
  name_ar: string;    // "قسم تحليل الأخطاء"
  name_en: string;    // "Error Analysis Department"
  mandate: string;    // سطر واحد: القسم ده مسؤول عن إيه
};

type Attachment = {
  id: string;
  url: string;
  filename: string;
  mime?: string;
  bytes?: number;
};

type UserMessage = {
  id: string;
  role: "user";
  text: string;
  created_at: string;
  locale?: "ar" | "en";
  attachments?: Attachment[];
};

type BrainMessage = {
  id: string;
  role: "brain";
  created_at: string;
  status: "routed" | "refused" | "error";
  text: string;                          // الجملة الظاهرة
  text_by_locale?: { ar?: string; en?: string } | null;
  executed: boolean;                     // false حتى بعد التحليل التخصصي
  stage: string;                         // "specialist_analysis" أو "routing_only"
  universities?: Array<{
    key: "game_development" | "software_engineering" | "cybersecurity";
    name_ar: string;
    status: "analysis_completed";
    executed: false;
    departments: string[];
    analysis: string;
  }>;
  university_agent_status?: "analysis_completed" | "not_invoked" | "runtime_unavailable" | "clarification_required";
  attachments?: Attachment[];            // نفس مرفقات رسالة المستخدم
  notice_ar?: string | null;             // وجوده = badge «بيانات تجريبية»
  notice_en?: string | null;
  brain: BrainDecision;
};

type BrainDecision = {
  task_id: string;
  kind: "single" | "split" | "consultation" | "unrouted";
  primary: DepartmentRef | null;         // null لو refused
  selected_by_user?: boolean;            // true لو المستخدم فرض القسم من القائمة
  score: number;                         // درجة الدليل الخام
  confidence: number;                    // 0..1
  confidence_method: string;             // "margin_v1"
  ranked: { department: DepartmentRef; score: number }[];  // كل الأقسام
  evidence: { term: string; weight: number; snippet?: string }[];
  consultations: { department: DepartmentRef; reason: string; trigger: string; mode: string }[];
  steps: { department: DepartmentRef; request: string; score: number; depends_on: number | null; why: string[] }[];
  invoked: string[];                     // department keys
  not_invoked: string[];                 // department keys
  rationale: string;                     // شرح القرار بالعربي
  audit: { ts: string; actor: string; action: string; outcome: string; detail?: object }[];
};

type ConversationSummary = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_department: string | null;
  department: DepartmentRef | null;
};
```

---

## ٥) القواعد اللي الواجهة بتعتمد عليها فعليًا

دي مش اقتراحات. الواجهة مكتوبة كده، ولو اختلفت هتحصل حاجة واحدة من دول: حقل مش هيظهر، أو رقم غلط، أو الشات هيبان مش متوصل.

1. **`brain.ranked` لازم تشمل كل الأقسام اللي عندك.** الواجهة بتحسب عرض كل بار = `score ÷ أعلى score`. لو أعلى score = ٠ والباقي أصفار، البارات هتطلع فاضية (الواجهة بتحمي نفسها من القسمة على صفر بس).
2. **`confidence` من ٠ لـ١**، والواجهة بتعرضها `%`. الطريقة الموثّقة (استخدمها عشان الأرقام تبقى متسقة):

   ```
   margin     = (primary_score - runner_up_score) / primary_score
   saturation = min(1, primary_score / 5)
   confidence = clamp01(margin × (0.45 + 0.55 × saturation))
   ```

   لو `primary_score = 0` ← `confidence = 0`. الحقل `confidence_method` بيتكتب `"margin_v1"` وبيظهر في التفاصيل.

3. **`refused`**: `primary = null`، `score = 0`، `evidence = []`، و`text` بيقول إن مفيش دليل كافٍ. الواجهة بترسم badge «مرفوض» بلون برتقالي ومش بترسم كارت قسم.
4. **`error`**: للاستثناءات. سيب `brain` موجودة بأي قيم متسقة (`task_id` ممكن يكون `"—"`)، وحط `text` مفهوم للمستخدم.
5. **`evidence`** = الكلمات اللي بنت القرار، ومعاها الوزن. الواجهة بترسمها chips. من غيرها المستخدم مش هيفهم ليه القسم ده اترشح.
6. **`audit`** = سجل العمليات للمهمة دي. الواجهة بتعرض `ts` (وقت) + `action` (نص لاتيني قصير) + `outcome` (`ok` أخضر، أي حاجة تانية أحمر).
7. **`primary.mandate`** بيظهر تحت اسم القسم. لو فاضي، المساحة بتفضل فاضية بس مش بتكسر.
8. **مفيش أي حقل إلزامي في `brain` غير `task_id` و`kind` و`ranked`.** الباقي اختياري، ونقصه بينضّف الواجهة مش بيكسرها.
9. **الواجهة مش بتعمل polling.** بتحدّث قائمة المحادثات بعد كل رسالة وبعد الحذف وبعد فتح الصور.
10. **`POST /api/chat` مش idempotent.** كل نداء = رسالة جديدة. مفيش retry تلقائي.

---

## ٦) Streaming (اختياري — المرحلة ٢)

الواجهة **مش** بتستخدمه دلوقتي: بتعمل `POST /api/chat` وتستنى الرد كامل، ومؤشر الكتابة بيظهر طول الانتظار. لو هتضيفه بعدين، الشكل المقترح:

```
POST /api/chat/stream   (Accept: text/event-stream)
```

```
event: routing
data: {"task_id":"T-...","phase":"classifying"}

event: reply
data: { ...نفس كائن الرد الكامل بتاع /api/chat... }

event: done
data: {}
```

- `event: error` بنفس شكل قسم ٢، وبعدها `done`.
- أي عميل بيقرا `reply` بس يقدر يتجاهل الباقي.

### ٦.١ تحويل الصوت على السيرفر (اختياري — لما تحتاجه بس)

الواجهة دلوقتي بتحوّل الصوت في المتصفح. لو العقل احتاج يستقبل الصوت الخام (دقة أعلى، أو دعم متصفح مش بيدعم Web Speech)، المسار المقترح:

```json
POST /api/transcribe
{ "audio_base64": "…", "mime": "audio/webm", "locale": "ar" }

200
{ "text": "في باج في الكود بيعمل crash لما البيانات فاضية", "provider": "server", "confidence": 0.93 }
```

ساعتها الواجهة بتبعت `transcript_provider: "server"` في `POST /api/chat`. **مفيش حاجة تانية بتتغير في الواجهة.**

---

## ٧) خريطة العقل الحقيقي ← العقد

دي نتيجة تشغيل فعلي لـ`CentralBrain.handle()` على الكود اللي في `MEXO-web/ENGINEERING-BRAIN-100K` (الكوميت `ed4281d`). مش قراءة نظرية.

### ٧.١ اللي `handle()` بيرجّعه

```json
{
  "task_id": "T-20261230-134624-3469",
  "created_at": "2026-12-30T13:46:24+00:00",
  "project": "default",
  "request": "في باج في الكود بيعمل crash لما البيانات فاضية",
  "actor": "brain.central",
  "status": "routed",
  "departments_invoked": [
    "error_analysis"
  ],
  "departments_not_invoked": [
    "programming",
    "software_architecture",
    "research_development",
    "game_development",
    "artificial_intelligence",
    "database_engineering",
    "networking",
    "cybersecurity",
    "performance_engineering",
    "testing_qa",
    "technical_documentation"
  ],
  "execution_log": [
    {
      "ts": "2026-12-30T13:46:25+00:00",
      "stage": "routing",
      "detail": "single -> error_analysis"
    }
  ],
  "route": {
    "kind": "single",
    "primary": "error_analysis",
    "rationale": "القسم المسؤول: error_analysis بدليل باج(3.0)، crash(3.0). لا توجد مهمة ثانية ولا استشارة مطلوبة.",
    "classification": {
      "department": "error_analysis",
      "score": 6.0,
      "ranked": [
        {
          "department": "error_analysis",
          "score": 6.0
        },
        {
          "department": "programming",
          "score": 3.0
        },
        {
          "department": "artificial_intelligence",
          "score": 0.0
        },
        [
          "… 9 more",
          0
        ]
      ],
      "evidence": [
        {
          "department": "error_analysis",
          "term": "باج",
          "weight": 3.0,
          "snippet": "في باج في الكود بيعمل cras"
        },
        {
          "department": "error_analysis",
          "term": "crash",
          "weight": 3.0,
          "snippet": " باج في الكود بيعمل crash لما البيانات فاضيه"
        }
      ]
    },
    "steps": [
      {
        "department": "error_analysis",
        "request": "في باج في الكود بيعمل crash لما البيانات فاضية",
        "score": 6.0,
        "depends_on": null,
        "why": [
          "باج",
          "crash"
        ]
      }
    ],
    "consultations": []
  },
  "delivery": {
    "summary_ar": "الطلب موجّه إلى error_analysis. التنفيذ داخل الأقسام لم يُبنَ بعد، فالمهمة محفوظة بحالة «موجّهة» فقط.",
    "executed": false,
    "note": "stage_one: routing only"
  }
}
```

### ٧.٢ المابنج

| في العقد | من العقل | ملاحظة |
|---|---|---|
| `reply.brain.task_id` | `record["task_id"]` | زي ما هو |
| `reply.brain.kind` | `record["route"]["kind"]` | `single` / `split` / `consultation` / `unrouted` |
| `reply.status` | `record["status"]` | `routed` ← `routed` · `refused` ← `refused` |
| `reply.text` | `record["delivery"]["summary_ar"]` | ⚠️ شوف ٧.٣ |
| `reply.executed` | `record["delivery"]["executed"]` | دايمًا `false` دلوقتي |
| `reply.stage` | `record["delivery"]["note"]` | `"stage_one: routing only"` |
| `brain.primary` | `record["route"]["primary"]` | ده **key**، لازم يتحوّل لـ`DepartmentRef` من الـregistry |
| `brain.score` | `record["route"]["classification"]["score"]` | خام |
| `brain.ranked` | `record["route"]["classification"]["ranked"]` | `[{department, score}]` — حوّل كل `department` لـ`DepartmentRef` |
| `brain.evidence` | `record["route"]["classification"]["evidence"]` | `[{department, term, weight, snippet}]` — خد `term/weight/snippet` بس |
| `brain.rationale` | `record["route"]["rationale"]` | جاهز |
| `brain.steps` | `record["route"]["steps"]` | `department` جوّاه key برضه |
| `brain.consultations` | `record["route"]["consultations"]` | `department` key |
| `brain.invoked` | `record["departments_invoked"]` | |
| `brain.not_invoked` | `record["departments_not_invoked"]` | |
| `brain.audit` | `AuditLog.tail(n)` مفلتر على `task_id` | شوف ٧.٤ |
| `brain.confidence` | **مش موجود في العقل** | احسبها بـ`margin_v1` من `ranked` |
| `brain.confidence_method` | — | `"margin_v1"` |

### ٧.٣ التلات حاجات اللي هتوقعك لو مش واخد بالك

**١. النصوص اللي جاية من العقل فيها الـkey الإنجليزي مش الاسم العربي.**
`delivery.summary_ar` و`route.rationale` الاتنين بيدخلوا فيهم الـkey (`error_analysis`). اللي راجع فعليًا من `rationale`:

```
"القسم المسؤول: error_analysis بدليل باج(3.0)، crash(3.0). لا توجد مهمة ثانية ولا استشارة مطلوبة."
```

`rationale` بيظهر في التفاصيل الكاملة في الكارت، فلو سيبته زي ما هو المستخدم هيقرا key إنجليزي في نص عربي. مرّره على نفس الاستبدال.
اللي راجع فعليًا:

```
"الطلب موجّه إلى error_analysis. التنفيذ داخل الأقسام لم يُبنَ بعد، فالمهمة محفوظة بحالة «موجّهة» فقط."
```

لو بعتها زي ما هي، المستخدم هيقرا `error_analysis` في نص الرد. الباك إند لازم يستبدلها باسم القسم العربي من `DepartmentRegistry` (عندك `spec.name_ar`)، أو يبني جملة جديدة.

**٢. `handle()` بيرمي `KeyError` على نص فاضي.**
`router.route("")` بيرجع `unrouted`، و`handle()` بتبني `record` وتكتب `summary_ar`… لكن المسار بيرجع قبل `decision.steps` عادي. اتأكد بنفسك: الاختبار الفعلي بيبان سليم على النص الفاضي، بس **`min_primary_score` = ١.٠** يعني أي رسالة من غير ولا كلمة مفتاحية واحدة بترجع `refused` — وده سلوك صح، بس الواجهة لازم تتعامل معاه (وهي بتعمل كده).

**٣. العقل بيكتب على الديسك.**
`handle()` بيكتب: `projects/<project>/tasks/T-*.json` + `logs/audit.jsonl` (بـ`os.fsync` لكل سطر). في سيرفر، ده يعني:
- مسار واحد مشترك بين كل المستخدمين إلا لو مرّرت `root=` مختلف لكل مستخدم.
- `CentralBrain(root=...)` بياخد مسار جذر، فاستخدمه لو عندك أكتر من مستخدم.
- لو السيرفر متعدد الخيوط، `AuditLog` فيه `threading.Lock` داخلي، بس إنشاء المهمة نفسه مش متزامن.

### ٧.٤ الـaudit لكل رسالة

`AuditLog.tail(n)` بيرجّع آخر سطور الملف كله، مش للمهمة الواحدة. عشان تطلع audit الرسالة:

```python
rows = [r for r in brain.audit.tail(500) if r["detail"].get("task_id") == task_id]
```

العقل بيكتب ٤ أنواع: `request_received` · `classification` · `route_decision` / `routing_refused` · `task_saved`.

---

## ٨) قائمة تحقق قبل ما تقول «خلصت»

- [ ] `GET /api/health` بيرجّع `backend` **مش** `"mock"` (وإلا الشريط هيفضل «باك إند تجريبي»).
- [ ] `POST /api/chat` برسالة عربية عادية بيرجّع `reply.brain.primary` بكائن كامل (key + اسم عربي + إنجليزي + mandate) — **مش** نص فيه `error_analysis`.
- [ ] `reply.text` مفيهوش أي `key` إنجليزي خام.
- [ ] `brain.ranked` فيه ١٢ عنصر مرتبين تنازليًا.
- [ ] رسالة فاضية ← ٤٠٠ `empty_message` بـ`message_ar`.
- [ ] `regenerate: true` بيرجّع رد جديد ومش بيضيف رسالة مستخدم مكررة.
- [ ] رفع صورة ← بتظهر في الرسالة، و`reply.attachments` فيها، وبتظهر في `/api/gallery`.
- [ ] حذف محادثة ← بتختفي من القائمة ومن المعرض.
- [ ] فتح الصفحة على الموبايل: القائمة بتفتح من الهامبرجر، والتبويبين شغالين.
- [ ] اختيار مهندس من القائمة ← الرد بيرجع بنفس القسم ده، والكارت بيقول إن القرار باختيار المستخدم.
- [ ] `department` بقيمة غلط ← ٤٠٠ `bad_request`.
- [ ] `transcript_provider: "browser"` بيعدي عادي، وأي قيمة تانية ← ٤٠٠ `bad_request`.

---

## ٩) اللي الواجهة بتعمله لو الباك إند لسه مش جاهز

الباك إند التجريبي (`mock-backend.js`) بيحقق جزء الواجهة التجريبي من العقد، وبيعلن عن نفسه في كل مكان:

- `GET /api/health` ← `"backend": "mock"`
- كل رد شات فيه `notice_ar` / `notice_en` ← badge **«بيانات تجريبية»** + تحذير أصفر في الكارت
- الشريط تحت في القائمة: **«باك إند تجريبي · عقد v1.0»**

يعني اللي بيفتح الواجهة مستحيل يفتكر إن العقل متوصل. لما تحط الباك إند الحقيقي، الحاجات دي بتختفي لوحدها من غير أي تعديل في الواجهة.
