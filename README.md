# HomeBite Backend (Rhea.js + Express 5 + MongoDB/Mongoose)

> **"Rooms without brokers. Meals from home."**

REST API backend for HomeBite, built on [Rhea.js](https://rhea.devcodehub.cloud) (Express 5), MongoDB with Mongoose, `@rheajs/auth` + `bcrypt`, Cloudinary, and configurable Speech-to-Text & AI providers.

---

## 1. Setup & Run

```bash
cd server
npm install
cp .env.example .env   # Fill in MONGODB_URI, JWT_SECRET, and optional provider keys
```

Start MongoDB locally (or point `MONGODB_URI` to Atlas):

```bash
docker run -d --name homebite-mongo -p 27017:27017 mongo:7
```

Run the server:

```bash
npm run dev      # Development with --watch
npm start        # Production (requires env vars loaded)
```

Seed demo data (1 admin, 2 owners, 2 cooks, 2 tenants, 24 PG listings, 9 cooks, menus, meal plans, reviews):

```bash
npm run seed
```

Run tests (uses `mongodb-memory-server` — no external MongoDB needed):

```bash
npm test
```

---

## 2. Environment Variables (`.env.example`)

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No (default `5000`) | HTTP server port |
| `NODE_ENV` | No (`development`) | `development` \| `test` \| `production` |
| `MONGODB_URI` | Yes | MongoDB connection URI (`mongodb://...`) |
| `JWT_SECRET` | Yes | Min 32-character secret for signing JWT access tokens |
| `JWT_EXPIRES_IN` | No (`15m`) | Access token expiry (`15m`, `1h`, etc.) |
| `CLIENT_URL` | No | Allowed Next.js frontend origin(s), comma-separated |
| `CLOUDINARY_CLOUD_NAME` | For uploads | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | For uploads | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | For uploads | Cloudinary API secret |
| `AI_PROVIDER` | No (`gemini`) | `gemini` \| `openai` \| `anthropic` \| `mock` |
| `AI_API_KEY` | For AI features | API key for the chosen `AI_PROVIDER` |
| `SPEECH_PROVIDER` | No (`whisper`) | `whisper` \| `deepgram` \| `google` \| `mock` |
| `SPEECH_API_KEY` | For voice menu | API key for the chosen `SPEECH_PROVIDER` |

---

## 3. API Reference (`/api`)

### Auth
| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Register `tenant`, `owner`, or `cook` (`admin` blocked) |
| `POST` | `/api/auth/login` | Public | Login with email & password (lockout after 5 failures) |
| `POST` | `/api/auth/refresh` | Public | Rotate refresh token |
| `POST` | `/api/auth/logout` | Public | Revoke refresh token |
| `GET` | `/api/auth/me` | Authenticated | Current user profile |

### PG Listings
| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `GET` | `/api/pgs` | Public | Search approved PGs (filters: `city`, `area`, `minRent`, `maxRent`, `category`, `roomType`, `ac`, `attachedBathroom`, `wifi`, `furnished`, `laundry`, `food`, `security`, `maxDistance`, `vegFood`, `sort`, `page`, `limit`) |
| `GET` | `/api/pgs/:id` | Public / Auth | Get PG details (owner contact hidden unless enquiry accepted) |
| `POST` | `/api/pgs` | `owner` | Create PG listing (starts as `pending`) |
| `PATCH` | `/api/pgs/:id` | `owner` (own) | Update own PG listing |
| `PATCH` | `/api/pgs/:id/status` | `owner` (own) | Pause, mark rented, or resume paused listing |

### Enquiries, Chat & Visits
| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `POST` | `/api/enquiries` | `tenant` | Send enquiry on an approved PG |
| `GET` | `/api/enquiries` | `tenant` \| `owner` | List own enquiries (contact info hidden until `accepted`) |
| `GET` | `/api/enquiries/:id` | Participant | View enquiry (contact info hidden until `accepted`) |
| `PATCH` | `/api/enquiries/:id` | `owner` (own) | Accept or reject enquiry |
| `GET` | `/api/enquiries/:id/messages` | Participant | List chat messages (only after `accepted`) |
| `POST` | `/api/enquiries/:id/messages` | Participant | Send chat message (only after `accepted`) |
| `POST` | `/api/visits` | `tenant` | Propose a visit slot |
| `PATCH` | `/api/visits/:id` | `owner` (own) | Confirm or cancel a visit slot |

### Cooks, Menus, Voice Listing & Meal Requests
| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `GET` | `/api/cooks` | Public | Search approved cooks (`area`, `vegType`, `price`, `rating`) |
| `GET` | `/api/cooks/:id` | Public | Cook profile with menu items and meal plans |
| `POST` | `/api/cooks/profile` | `cook` | Create or update cook profile |
| `POST` | `/api/menu` | `cook` | Add a menu item |
| `PATCH` | `/api/menu/:id` | `cook` (own) | Update own menu item |
| `POST` | `/api/menu/voice` | `cook` | Upload audio (`audio` field) -> returns DRAFT `{ items[], mealType, price }` without publishing |
| `POST` | `/api/menu/voice/confirm` | `cook` | Confirm edited draft and publish (`createdBy: "voice"`) |
| `POST` | `/api/meal-plans` | `cook` | Create single/weekly/monthly meal plan |
| `POST` | `/api/meal-requests` | `tenant` | Request a menu item or meal plan |
| `PATCH` | `/api/meal-requests/:id` | `cook` (own) | Update status (`accepted`, `preparing`, `completed`, `rejected`) |
| `GET` | `/api/cook/earnings` | `cook` | Completed orders and earnings summary |

### Tools, Social & Admin
| Method | Endpoint | Auth / Role | Description |
| --- | --- | --- | --- |
| `POST` | `/api/match` | `tenant` | Smart Living Match (deterministic scoring + optional AI note parsing/explanations) |
| `POST` | `/api/upload` | `owner` \| `cook` | Upload image (`file` field) to Cloudinary |
| `POST` | `/api/reviews` | `tenant` | Review listing (after accepted enquiry) or cook (after completed meal request), 1 per user per target |
| `POST` | `/api/reports` | Authenticated | Report a listing, cook, or user |
| `GET` | `/api/notifications` | Authenticated | List notifications |
| `PATCH` | `/api/notifications/:id/read` | Authenticated (own) | Mark notification read |
| `GET` | `/api/admin/pending` | `admin` | List pending PG listings and cook profiles |
| `PATCH` | `/api/admin/review/:id` | `admin` | Approve/reject PG or cook & set verification flags (`simulated: true`) |
| `GET` | `/api/admin/reports` | `admin` | List reports |
| `PATCH` | `/api/admin/reports/:id` | `admin` | Action or dismiss report |
| `GET` | `/api/admin/stats` | `admin` | Platform summary statistics |

---

## 4. Known Gaps & Limitations

- **Per-record ownership checks**: Rhea.js does not include built-in per-record authorization; HomeBite implements `requireOwnership` and participant checks in Express middleware and services.
- **Password reset & OTP/MFA**: Not provided by `@rheajs/auth` and not implemented in this version.
- **Verification**: Listing/cook verification flags are **simulated** (`simulated: true`). Payments are handled offline directly with the owner and HomeBite team.
- **Voice-to-Food (Hindi / Marathi / English)**: Integration is wired for Whisper, Deepgram, and Google Speech + Gemini/OpenAI/Anthropic, and tested with mocked providers; live multilingual accuracy requires configured API keys and live audio testing.
