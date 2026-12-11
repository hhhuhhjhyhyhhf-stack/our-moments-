# Our Moments

A private, responsive photo-sharing app built with React, TypeScript, Vite, Tailwind CSS, Framer Motion, and Supabase.

## Run locally

```sh
npm install
npm run dev
```

Without Supabase credentials the app runs in **private preview** mode. The gallery starts empty, and uploads are stored in this browser's IndexedDB and never sent to a server. The app does not add demo photos; neutral placeholders appear until real media is uploaded.

The sidebar has a dedicated **Games** section. **لعبتي** is the existing Arabic multiplayer team quiz at `/game/`; **DOMINION — THE QUIZ ARENA** is a separate strategy-trivia game at `/dominion/`; and **الممثل** is a secret-role party game at `/actor/`. In الممثل, each round gives the same private task to everyone except one hidden actor. Players vote secretly from their phones: a majority vote for the actor wins for the group, a majority vote for an innocent wins for the actor, and a round without a majority continues up to four attempts. Private online rooms require sign-in and the server checks accepted two-way friendships before admitting players. Invite links return through the signed-in Our Moments app. Each game has its own WebSocket endpoint and server-owned room state. Run the tests with `npm test`. Add future playable games to the `gameLibrary` list in `src/App.tsx`.

لعبة «تحدي الصور» الجديدة تعتمد غرفًا خاصة برمز من 5 أحرف وأرقام، وتقسم اللاعبين إلى فريقين يختاران اسميهما، بينما يبقى منشئ الغرفة حكمًا فقط ولا يلعب. زمن كل فريق 45 ثانية، عقوبة التخطي ثلاث ثوانٍ، والفوز بالمباراة من يفوز بثلاث جولات. المضيف يشاهد الإجابة ويتحكم في صح والتخطي والإيقاف والجولة التالية، والصور مضمّنة داخل الخادم ولا تعتمد على صور عشوائية خارجية.

For friends on the same Wi-Fi, use the Vite **Network** URL printed in the terminal and keep both development processes running. On a hosted deployment, share the deployed app URL and the in-game room code or invitation link.

For production, run `npm run build` and `npm start`. The Node server serves the built app and all three games from one origin, including game rooms, invite links, QR codes for لعبتي, and separate WebSocket connections. During development, Vite proxies `/api`, `/game`, `/dominion`, and `/actor` to the Node server (game paths also proxy WebSockets). The root [`render.yaml`](./render.yaml) deploys them together to Render. Game rooms are held in memory and are cleared when the service restarts or sleeps.

## Connect Supabase

1. Create a Supabase project and copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to that project's public URL and anon/publishable key. Never put a service-role key in the frontend.
3. Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL editor. For existing projects, apply any missing migrations: [`supabase/face_tags_migration.sql`](./supabase/face_tags_migration.sql) adds face tags, [`supabase/memory_features_migration.sql`](./supabase/memory_features_migration.sql) adds private memory notes and collections, [`supabase/online_presence_migration.sql`](./supabase/online_presence_migration.sql) enables authenticated members-only live presence, [`supabase/friendships_permissions_migration.sql`](./supabase/friendships_permissions_migration.sql) grants the RLS-protected access needed for friend lists and requests, [`supabase/friends_chat_permissions_migration.sql`](./supabase/friends_chat_permissions_migration.sql) grants the RLS-protected access needed for shared albums and private chat, [`supabase/message_edit_delete_migration.sql`](./supabase/message_edit_delete_migration.sql) enables sender-only message editing and deletion, [`supabase/notifications_migration.sql`](./supabase/notifications_migration.sql) enables private friend-request, like, and comment notifications, [`supabase/group_chats_migration.sql`](./supabase/group_chats_migration.sql) adds private group conversations, and [`supabase/push_notifications_migration.sql`](./supabase/push_notifications_migration.sql) enables private sound and phone push events. Run each migration once; apply the push migration after notifications and group-chat migrations.
4. Seed one bootstrap invitation in the SQL editor. Replace the example value with a long, unique code and keep it for your initial registration:

   ```sql
   insert into public.invitations (code_hash)
   values (encode(extensions.digest('REPLACE_WITH_A_LONG_RANDOM_BOOTSTRAP_CODE', 'sha256'), 'hex'));
   ```

5. Create your host account through the app using that bootstrap code, then promote the confirmed account to administrator in the SQL editor:

   ```sql
   insert into public.space_admins (user_id)
   select id from auth.users where email = 'you@example.com';
   ```

6. In the app, sign in and use **Invite a friend** to create a one-time invitation code. Registration requires that code and email confirmation.
7. Add your local and deployed URLs to Supabase Auth's allowed redirect URLs.

To enable background phone notifications, set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, and `PUSH_VAPID_SUBJECT` as server-only variables in Render. Generate a VAPID pair with `npx web-push generate-vapid-keys`; keep the private key only in the server environment and never use a `VITE_` prefix. After deploying, open the notification bell and choose **Enable phone alerts** on each device. On iPhone, add the site to the Home Screen first; the operating system controls notification sound and may silence it through device settings.

Photos are uploaded to the private `moments` storage bucket. HEIC/HEIF photos are converted to JPEG in the browser before upload so they work across browsers; the conversion has a 60-second limit and the original HEIC file is not sent to storage. Signed-in friends can read each other's posts and media; only the owner can upload, edit, or delete their media. Friendship relationships are mutual and are created when a friend request is accepted. Invitation codes are stored as hashes. Memory notes and collections are private to the account that created them; RLS prevents friends from reading those tables.

Group chats are private to their members. Only the creator can invite their accepted friends, and each group is limited to 30 members. Group messages and attachments are protected by row-level security and private storage policies.

## Optional face tagging

When adding an image, you can separately consent to on-device face-box detection. The app uses the locally bundled MediaPipe BlazeFace model and WASM runtime; the photo is not sent to a face-recognition service. You can manually enter names for detected faces. Only those names are saved with the post—face boxes are discarded after the upload, and no face embeddings or biometric templates are created or stored. Detection is optional, requires consent for each image, and can be skipped. The model may miss faces or return false detections.

The bundled `@mediapipe/tasks-vision` runtime and BlazeFace model are distributed under Apache-2.0; see [`public/mediapipe/NOTICE.txt`](./public/mediapipe/NOTICE.txt) and [`public/mediapipe/LICENSE`](./public/mediapipe/LICENSE).

## Security controls and deployment checklist

- The browser uses only the Supabase public anon/publishable key. It is not a secret; database RLS is the security boundary. The client rejects service-role/secret keys and non-HTTPS Supabase URLs outside local development. Never place a service-role key in any `VITE_*` variable.
- Supabase Auth handles password hashing and reset tokens. In the Supabase dashboard, require email confirmation, set the minimum password length and leaked-password protection, keep auth rate limits enabled, set password-recovery links to expire within 30 minutes, and restrict redirect URLs to the exact local/deployed origins you use.
- The database schema validates profile, post, comment, message, and invitation inputs; message reads go through a parameterized RPC. RLS protects member data. Insert limits apply to posts (10/hour), comments (30/hour), friend requests (10/hour), messages (30/minute), and invitations (10/hour). Successful limited actions are recorded in `security_audit_log`; only admins can read that table. Rejected transactions cannot persist their own audit rows, so inspect Supabase Auth/Postgres logs and configure provider-side alerts for failed sign-ins and rate-limit rejections.
- Storage enforces a private bucket, an allowlist of image/video MIME types, and a 50 MB limit. The browser also validates type and size. MIME metadata is not malware scanning or byte-level file-signature verification; do not allow SVG or HTML uploads.
- React escapes rendered text and the deployment CSP restricts executable sources. Its `wasm-unsafe-eval` allowance enables local MediaPipe WebAssembly compilation without enabling JavaScript `eval`. The public `_headers` file supplies CSP, HSTS, anti-framing, MIME-sniffing, referrer, and permissions headers on hosts that support this format (such as Netlify and Cloudflare Pages). The unified Node server also sends these security headers and permits same-origin framing only for the embedded game. Configure your host to redirect HTTP to HTTPS; HSTS alone only takes effect after a secure visit. If you use another host or a custom Supabase domain, translate the headers and adjust the CSP allowlist for that exact deployment.
- Configure the API's CORS/allowed-origin settings at the hosting or Supabase provider for the exact deployed origin; do not use `*` as an access-control mechanism. CORS is not a substitute for authentication or RLS.
- This Vite SPA currently uses Supabase's browser-persisted bearer session, not HttpOnly cookies. CSRF protection is therefore not applicable to its current auth transport. HttpOnly/Secure/SameSite cookies and a CSRF token require a server-side/BFF or SSR auth architecture; they cannot be safely added from browser code alone.
- There are no payment or price flows in this app. There is also no admin web dashboard; invitation creation is restricted by the database RPC to `space_admins`.
- These controls are defined in code/schema but have not been applied to or tested against a live Supabase project. Provider dashboard settings, hosting headers, redirects, CORS allowlists, and log alerts must be verified after deployment.

## Current scope

The app includes responsive navigation, light/dark themes, search, album filtering, an immersive keyboard/swipe viewer, local photo/video uploads with in-browser HEIC/HEIF-to-JPEG conversion, optional on-device face detection and manual name tagging, Supabase email sign-in/registration/password reset, signed private media uploads, reactions, comments, friend requests, realtime notifications for friend requests/likes/comments, members-only live presence, private direct and group messages with photo/video attachments, basic profile editing and private profile-photo upload/change/removal, invitation creation, a PWA app shell, the multiplayer Arabic quiz game at `/game/`, Dominion at `/dominion/`, and the secret-role game الممثل at `/actor/`. The gallery contains only member-uploaded media, with neutral placeholders for missing media. The SQL schema also provisions albums, profiles, friendships, saved posts, comments, likes, notifications, and private messages with row-level security.

The device-only photo preview is not a multi-user server. Cloud sharing, friends, and chat become live only after a Supabase project is configured and the SQL setup above is completed. Games keep rooms in server memory; the existing Arabic quiz does not require Supabase sign-in, while Dominion and الممثل online rooms verify signed-in accounts and accepted friendships. A dedicated admin moderation dashboard and profile-cover editing are not included yet.
