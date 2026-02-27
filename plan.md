# Implementation Plan — Co‑Authors (BASIC + ADVANCED)

This plan implements the user story “As a user, I want to add co-authors to my articles so that multiple people can edit them together,” covering both BASIC and ADVANCED requirements on the existing stack (NestJS + Mikro‑ORM backend, React + Redux frontend).

Alignment with User Story & Acceptance Criteria
- Create Article Page: Co‑Authors field
  - Covered in sections 5 (BASIC) and 6 (ADVANCED): single text input for comma‑separated emails, and multi‑select dropdown of users.
- Edit Article Page: Allow co‑authors to edit
  - Covered in sections 3 and 7: backend authorization allows author or any co‑author; frontend removes author‑only redirect.
- BASIC requirements
  - Users enter comma‑separated emails (section 5).
  - Last save wins (section 7, BASIC mode when locking disabled).
- ADVANCED requirements
  - Multi‑select dropdown of existing users (section 6; service getUsers).
  - Lock on open; released on save, navigation away, or 5‑minute inactivity (sections 3 and 6).
  - Other co‑authors see an error when trying to edit a locked article (HTTP 423 surfaced; section 6).
  - If user loses lock (e.g., disconnect), an error is shown and editor is disabled (section 6).
- Scope notes
  - “Online” defined as having an active lock with lastSeenAt within 5 minutes (section 1, Locking model + section 7).
  - All other pages unchanged and continue showing only the original author (section 1 note and section 11).
  - Unrelated bugs/improvements excluded (stated in scope and section 11).
- Acceptance tests
  - Section 10 maps directly to Tests 1–3 and specifies required screenshots.

Feature flags (frontend):
- settings.enableAdvancedCoauthoring (default true for acceptance)
- settings.enableArticleLocking (default true for acceptance)

Architecture overview:
- Co-authoring is modeled as a many-to-many relationship between Article and User.
- Locking is modeled as a dedicated ArticleLock entity ensuring at most one active lock per article.
- Backend enforces authorization and locking; frontend UI respects feature flags and surfaces errors.

1) Data Model
- Article.coAuthors (ManyToMany<User>):
  - File: backend/src/article/article.entity.ts
  - Add property:
    - @ManyToMany({ entity: () => User, pivotTable: 'article_to_coauthor', joinColumn: 'article_id', inverseJoinColumn: 'user_id', hidden: true })
    - coAuthors = new Collection<User>(this);
  - Keep Article.toJSON unchanged to avoid exposing co-authors on non-editor pages (scope note).

- Locking model (ADVANCED):
  - New entity: backend/src/article/article-lock.entity.ts
    - id: PK (int)
    - article: ManyToOne<Article> (unique)
    - lockedBy: ManyToOne<User>
    - createdAt: datetime (default now)
    - lastSeenAt: datetime (updated by heartbeat)
  - Unique index on article_id to ensure one active lock per article.
  - Register in article.module.ts via MikroOrmModule.forFeature([Article, Comment, User, ArticleLock]).

- Migrations:
  - Pivot table article_to_coauthor (article_id, user_id) with indexes and FKs.
  - article_lock table with unique(article_id), index(last_seen_at), FKs to article and user.

2) Backend DTOs & Contracts
- CreateArticleDto — extend with optional:
  - coAuthorIds?: number[]
  - coAuthorEmails?: string[]
- UpdateArticleDto — all fields optional, including:
  - coAuthorIds?: number[]
  - coAuthorEmails?: string[]
- Resolution rules:
  - Prefer coAuthorIds when provided; else use coAuthorEmails.
  - Resolve only existing users; ignore unknown emails; deduplicate; exclude the author.

3) Backend Services & Controllers
- ArticleService.create(userId, dto):
  - Create Article with title, description, body, tagList (default empty array if missing).
  - Resolve co-authors per rules above; add to article.coAuthors.
  - Persist; return same shape as before (do not include co-authors in response).

- ArticleService.update(userId, slug, articleData: UpdateArticleDto):
  - Load article with author and coAuthors.
  - Lock check (ADVANCED): if another user holds an active lock (lastSeenAt within 5 minutes), reject with HTTP 423.
  - Authorization: allow if current user is author OR a co-author; else 403.
  - Assign primitive fields from articleData.
  - If coAuthorIds/emails provided, recompute full co-author set and replace.
  - Persist; return same shape as before.

- Locking service methods (ADVANCED):
  - POST /articles/:slug/lock
    - If no lock exists or it’s expired, or held by same user: create/refresh as current user and return { ok: true }.
    - Else if held by another user and still active: throw 423 (“Article is locked by another user”).
  - POST /articles/:slug/heartbeat
    - If current user holds lock: update lastSeenAt; return { ok: true }.
    - If no lock: 409 (“No active lock”).
    - If lock owned by another: 423.
  - POST /articles/:slug/unlock
    - If current user holds lock: remove; return { ok: true }. Otherwise, idempotent { ok: true }.

- Controller wiring:
  - POST /articles (unchanged) accepts optional { coAuthorIds?, coAuthorEmails? } in body.article.
  - PUT /articles/:slug uses UpdateArticleDto; enforces auth + lock; returns updated article.
  - New endpoints:
    - POST /articles/:slug/lock
    - POST /articles/:slug/heartbeat
    - POST /articles/:slug/unlock
  - Protect new endpoints with AuthMiddleware in ArticleModule.

- Error codes and messages:
  - 403 -> “Not allowed to edit (not a co-author)”
  - 423 -> “Article is locked by another user”
  - 409 -> “No active lock (yours expired or never acquired)”

4) Frontend Types & Services
- Types:
  - frontend/src/types/article.ts — ensure ArticleForEditor includes:
    - coAuthorEmails?: string[]
    - coAuthorIds?: number[]

- API service (frontend/src/services/conduit.ts):
  - createArticle({ ...fields, coAuthorEmails?, coAuthorIds? })
  - updateArticle(slug, { ...fields, coAuthorEmails?, coAuthorIds? })
  - getUsers() for ADVANCED multi-select (supports pagination or basic list as available).
  - lockArticle(slug) -> 200|423
  - heartbeatArticle(slug) -> 200|409|423
  - unlockArticle(slug) -> 200

5) Frontend UI — BASIC
- New Article and Edit Article forms:
  - Add a “Co‑Authors” input: single text field with comma‑separated emails (e.g., john@ex.com, jane@ex.com).
  - Local state: coAuthorsText (string).
  - On submit (New + Edit): split by “,”, trim, filter empties, and pass as coAuthorEmails.

- Edit flow:
  - Remove client-side author‑only redirect; render editor and rely on backend authorization (403) and lock status (423).
  - If locking disabled (BASIC), both users can edit and “last save wins.”

6) Frontend UI — ADVANCED
- Feature flags in frontend/src/config/settings.ts:
  - enableAdvancedCoauthoring, enableArticleLocking (both default true for acceptance)

- Multi-select co-authors (when enableAdvancedCoauthoring = true):
  - Render dropdown from getUsers() result (id + username/email display).
  - Local state: selectedCoAuthorIds: number[].
  - On submit: set article.coAuthorIds = selectedCoAuthorIds (fallback to emails if provided).

- Locking lifecycle (when enableArticleLocking = true):
  - On mount of EditArticle:
    - POST /articles/:slug/lock
      - If 200: enable editing; start setInterval heartbeat every 30s -> POST /articles/:slug/heartbeat.
      - If 423: show “Article is locked by another user”, disable inputs and submit button.
  - On unmount:
    - Clear heartbeat; best‑effort POST /articles/:slug/unlock (ignore network errors).
  - On successful save:
    - Best‑effort unlock and navigate away.
  - On heartbeat failure:
    - If 409/423: show “Lock lost or taken by someone else,” disable form and prevent submit.

- Offline handling:
  - Heartbeats stop; server expires lock after 5 minutes; user must re-acquire when back online.

7) Authorization & Concurrency Semantics
- Authorization on update:
  - Allowed: author OR any co-author.
  - Forbidden: non-author and non-co-author -> 403.
- BASIC: enableArticleLocking=false -> “last save wins.”
- ADVANCED: enableArticleLocking=true -> server rejects concurrent edits with 423; 5‑minute expiry from lastSeenAt.

8) Migrations (aligned with InitialMigration style)
- article_to_coauthor:
  - create table `article_to_coauthor` (`article_id` int unsigned not null, `user_id` int unsigned not null) engine=InnoDB;
  - add index on article_id, user_id; primary key (article_id, user_id).
  - FKs:
    - article_id -> article(id) on update cascade on delete cascade
    - user_id -> user(id) on update cascade on delete cascade
- article_lock:
  - create table `article_lock` (`id` int unsigned not null auto_increment primary key, `article_id` int unsigned not null unique, `locked_by_id` int unsigned not null, `created_at` datetime not null, `last_seen_at` datetime not null) engine=InnoDB;
  - index `article_lock_last_seen_at_index`(`last_seen_at`);
  - FKs:
    - article_id -> article(id) on update cascade on delete cascade
    - locked_by_id -> user(id) on update cascade on delete cascade

9) File-by-file Change Map
- Backend:
  - backend/src/article/article.entity.ts — add ManyToMany coAuthors.
  - backend/src/article/article-lock.entity.ts — new entity definition.
  - backend/src/article/article.service.ts — implement co-author resolution, authorization, and lock/heartbeat/unlock.
  - backend/src/article/article.controller.ts — expose new endpoints (lock, heartbeat, unlock); accept co-author fields on create/update.
  - backend/src/article/article.module.ts — register ArticleLock entity and protect new routes with AuthMiddleware.
  - backend/src/article/dto/{create-article.dto.ts, update-article.dto.ts} — extend DTOs.
  - backend/src/migrations/*.ts — add migration for pivot + lock tables.
  - backend/mikro-orm.config.ts — include ArticleLock and new migration in config.

- Frontend:
  - frontend/src/types/article.ts — ensure ArticleForEditor has coAuthorIds/coAuthorEmails.
  - frontend/src/services/conduit.ts — add getUsers, lockArticle, heartbeatArticle, unlockArticle; pass coAuthors in create/update.
  - frontend/src/config/settings.ts — add feature flags.
  - frontend/src/components/ArticleEditor/ArticleEditor.slice.tsx — local state for coAuthorsText, selectedCoAuthorIds, locked.
  - frontend/src/components/ArticleEditor/ArticleEditor.tsx — add BASIC input, ADVANCED multi-select, disable form when locked, wire submit.
  - frontend/src/components/Pages/NewArticle/NewArticle.tsx — parse coAuthorsText to emails on submit.
  - frontend/src/components/Pages/EditArticle/EditArticle.tsx — remove author-only redirect; implement lock lifecycle (lock on mount, heartbeat interval, unlock on unmount); show error messages.

10) Acceptance Tests (traceability)
- Test 1 — Create with co-author:
  - Given: Logged in as Zolly.
  - When: Create a new article and add John as co-author (BASIC: enter john@example.com; ADVANCED: select John).
  - And: Save the article.
  - Then: The article is saved successfully.
  - Screenshot: New Article page showing co-author field and successful save.

- Test 2 — Co-author edit:
  - Given: Logged in as John.
  - When: Open the article shared by Zolly and start editing.
  - Then: You are able to modify the article.
  - Screenshot: Editing view as John with changes applied.

- Test 3 — Concurrent edit:
  - Given: Logged in as Zolly in a new incognito window and open the article.
  - When: Try to edit the article:
    - BASIC: You are allowed to edit it. If both Zolly and John save, John’s version is kept (last save wins).
    - ADVANCED: You receive an error because the article is locked.
  - Screenshot: Error message “Article is locked by another user” (ADVANCED) or both editors visible (BASIC).

11) Risks, Edge Cases, and Notes
- Unknown emails are ignored; users are never auto-created from emails.
- Deduplicate co-authors; exclude the original author from co-author list.
- Unlock is idempotent; heartbeat resets lastSeenAt; lock expires after 5 minutes of inactivity.
- If network loss occurs, user may lose the lock; subsequent heartbeat should surface an error and disable the editor.
- Keep co-authors hidden from general article responses to respect scope (only original author displayed elsewhere).

12) Rollout & Checklist
- Backend
  - Add entity + migration for article_to_coauthor and article_lock.
  - Extend DTOs and controller wiring.
  - Implement service logic: co-author resolution, authorization, locking.
  - Register ArticleLock in module and mikro-orm config; protect routes with AuthMiddleware.
- Frontend
  - Add feature flags.
  - Add API calls: getUsers, lock/heartbeat/unlock; pass co-author fields on create/update.
  - BASIC: add co-authors text input and email parsing.
  - ADVANCED: add multi-select of users; implement locking lifecycle.
  - Remove client-side author-only redirect in EditArticle; handle 403/423/409 with visible messages.
- Verification
  - Execute Acceptance Tests 1–3 and capture required screenshots.
  - Confirm non-editor pages remain unchanged and show only the original author.

Pending Items in this Plan
- None. The plan fully specifies all BASIC and ADVANCED requirements, acceptance tests, data model, API contracts, UI flows, and error handling with no TBDs or unspecified behaviors.

Definition of Done
- All acceptance tests pass with screenshots captured.
- Feature flags allow toggling BASIC/ADVANCED behavior from frontend settings.
- Non-editor pages unaffected; original author is still displayed everywhere else.
- No unrelated features or refactors introduced.
