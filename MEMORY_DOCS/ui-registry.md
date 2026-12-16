# UI Registry — ACE / Biblio

> Last updated: 2026-12-16. Inventory of every screen and reusable UI element that
> exists today, plus where it lives and its status. Update this in the same change
> whenever you add/rename a screen or component. See `ui-rules.md` + `ui-tokens.md`.

## Merchant App — React Native + Expo (`ace-merchant-app/`)

Routing: `expo-router` (file-based). Hardened Custom Auth via `expo-secure-store` (`src/store/authStore.ts`), zero-box `/hub` (`app/(tabs)/more.tsx`), and 4-tier Biblo Glass (`BibloGlassSurface`).

| Screen / file | Route | Purpose | Status |
|---|---|---|---|
| `app/_layout.tsx` | root | Nav/tab setup, theme provider, SecureStore auth + scoped offline persistence (`30m` maxAge), full cache wipe on logout. | ✅ hardened |
| `app/(tabs)/_layout.tsx` | `/(tabs)` | Dual tab sets: Set 1 (Home, Chats, Orders, Hub) and Set 2 (Inbox, CRM, Finance, Profile). | ✅ updated |
| `app/(tabs)/index.tsx` | `/` | **Command Center** (home). Order velocity, cash flow, daily briefing, exception queue. | 🟡 functional (needs Phase 4 no-boxes polish) |
| `app/(tabs)/more.tsx` | `/hub` | **Hub** (no-box architecture). Inline profile header, 3-tab quick tools, `ChannelConnectionsList`, `BibloGlassSurface` feature rows. | ✅ redesigned |
| `app/(tabs)/profile.tsx` | `/profile` | **Profile** tab (replaces Tokens). Photo upload/remove (`exif: false` + 2MB magic-byte API), identity metadata, account/wallet/channels links. | ✅ built |
| `app/settings.tsx` | `/settings` | **Settings**. Reorganized in Part 2 order: Account & Security, AI & Automation, Channels & Integrations, Notifications & Alerts, Appearance (Biblo Glass), Support & Legal (`consent_records`). | ✅ redesigned & wired |
| `app/(tabs)/catalog.tsx` | `/catalog` | **Inventory Oracle**: product list + WhatsApp catalog sync trigger. | ✅ functional |
| `src/components/Avatar.tsx` | — | Photo + deterministic brand-tinted initials rendered immediately (no blank state). | ✅ reusable |
| `src/components/BibloGlassSurface.tsx` | — | 4-tier glass container (`full`/`medium`/`lite`/`off`) + OS Reduce Transparency / `reduceEffects` fallback. | ✅ reusable |
| `src/components/ChannelConnectionsList.tsx` | — | Shared Channels list (WhatsApp Quick Connect + ToS consent modal, Email forwarding, Business API waitlist). | ✅ reusable |
| `src/components/PulsingSkeleton.tsx` | — | Single shared Reanimated opacity + `useReducedMotion()` + custom skeletons (`HubSkeleton`, `InboxSkeleton`, `ProfileSkeleton`, `FinanceSkeleton`, etc.). | ✅ reusable |
| `src/components/SettingsRows.tsx` | — | Reusable typed `NavRow`, `ToggleRow`, `StepRow`, `ThemePicker` with `>=13px` readable typography & icon+text semantics. | ✅ reusable |
| `src/api/client.ts` | — | Typed HTTP client for merchant-api with SecureStore bearer auth and Zod-safe settings/profile/consent mutations. | ✅ hardened |

**Planned (Phases 4–6):** Email Lead Inbox UI (Part 5), Home no-boxes polish, native Dev Build for Biblo Floating Assistant / iOS Live Activities & Widgets (Part 5B).

## Admin Portal — Vite + React (`ace-whatsapp/apps/admin-portal/`)

Internal ACE-ops dashboard. Plain inline styles (object `S` in `App.tsx`).

| File | Purpose | Status |
|---|---|---|
| `src/main.tsx` | Vite entry, mounts `<App/>`. | ✅ |
| `src/App.tsx` | **Merchant Management**: load merchant by id, show seller context + catalog table, trigger catalog sync. | ✅ functional |
| `src/api.ts` | Typed client for merchant-api; exports `api`, `Merchant`, `Product`. | ✅ |
| `index.html` | Vite host page. | ✅ |

**Not built (spec'd):** AI Performance, System Health (queue depth), Billing, merchant
onboarding form (currently load-by-id only), enterprise data-product dashboards (Phase 3).

## Customer PWA (`ace-whatsapp/apps/customer-pwa/`)

🔲 **README only — not started.** Intended: Next.js PWA opened from a WhatsApp link;
catalog browse, size/variant select, address confirm, checkout (bank transfer / card /
POD), pre-filled from Global Buyer ID. Must load <2s on 3G.

## Reusable primitives (currently inlined, not yet extracted)

| Primitive | Defined in | Notes |
|---|---|---|
| `Field` (label + TextInput, multiline option) | merchant-app `settings.tsx` | Candidate to extract to a shared components dir. |
| `Row` (key/value line) | merchant-app `settings.tsx`, admin `App.tsx` | Duplicated — extract on next touch. |
| Chip (selectable, active state) | merchant-app `settings.tsx` (dialect picker) | Pill style from `ui-tokens.md`. |
| Card / Section | both apps (inline styles) | Standardize via tokens. |
| Primary / Ghost button | admin `App.tsx`, merchant-app | `--green-primary` solid vs outline. |

> **Tech-debt flag:** no shared component library or theme module yet. When the same
> primitive is needed a 3rd time, extract it (merchant-app → `src/components/`, web →
> a shared `ui/` package) and record it here.

## Phase-2 surface (`ace-platform/apps/web-app`)

🔲 Next.js "Commerce OS" (respond.io-style: Unified Inbox, Playbooks canvas, Contacts/CRM,
Command Center). Design only (`ace-platform/docs/COMMERCE_OS_DESIGN.md`). Not on the green
merchant palette — treat as a separate, later design system.