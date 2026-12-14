# Video Stream API

Node.js REST API for both creator and viewer flows in the supplied designs.
Creators manage content, series, community, memberships, earnings, and analytics.
Viewers choose interests, discover creators and series, watch videos, join
memberships, and manage subscriptions. Videos are stored in Bunny Stream;
application and ownership data is stored in MySQL.

## Requirements

- Node.js 18 or newer
- MySQL 5.6 or newer (MySQL 8 recommended)
- A Bunny Stream video library and its API key

## Setup

1. In PowerShell, create the database and all creator and viewer tables with
   `Get-Content .\database\schema.sql | mysql -u root -p`. Use this file for a
   fresh database; it contains the complete current schema.
2. Copy `.env.example` to `.env`, then set the MySQL credentials, a random
   `JWT_SECRET` of at least 32 bytes, and your Bunny Stream library ID and API key.
3. Install dependencies with `npm install`.
4. Start the API with `npm start` (`npm run dev` enables Node's watch mode).

The API listens on `http://localhost:3000` by default. Keep `.env` private; the
Bunny API key must only be used by the server.

## Import and run in Postman

1. Start the API and create the MySQL database using the setup above.
2. In Postman, choose **Import** and select
   [`postman/Video-Stream-API.postman_collection.json`](./postman/Video-Stream-API.postman_collection.json).
3. Select the collection, open **Variables**, and set `baseUrl` if the API is not
   running at `http://localhost:3000`.
4. Run **Register** or **Login** first. The response script stores the returned
   JWT in the collection's `token` variable for creator requests.
5. Run **Save creator profile**, create a membership tier, and create/upload videos
   and series to populate the creator page.
6. In **Viewer app flow**, run **Register viewer account** or **Login viewer account**.
   These requests save a separate token to `viewerToken`; the rest of that folder uses
   this viewer identity.
7. Follow the **Viewer app flow** requests from interest categories through
   memberships. Use a separate account from the creator account to follow/join.
8. Copy returned IDs into `videoId`, `seriesId`, `postId`, `optionId`, and
   `creatorId` when needed. Collection scripts fill several IDs from responses.
9. For **Upload video bytes**, select **Body → binary → Select File** in Postman.
   This endpoint requires raw bytes, not form-data or JSON.

The collection contains all API routes. A create-poll request returns `postId`;
after creating a poll, retrieve its options using **Get community post** and copy
an option ID to `optionId` to vote.

## Creator app flow from the design

1. Register or log in to receive a bearer token, then create the creator profile.
2. Load the dashboard summary for views, earnings, followers, members, and content.
3. Create video content in Bunny Stream or create a community post, discussion,
   live Q&A, or poll.
4. Create a series and add uploaded videos as ordered lessons.
5. Follow creators and engage with community posts using comments and poll votes.
6. Review membership, tip, paid-content, and other earnings; view member records.
7. Review daily audience growth, engagement, video views, revenue, and top videos.

## Viewer app flow from the design

1. Register or log in, then save one or more content interests during onboarding.
2. Load the home feed, including content from followed creators and matching interests,
   plus saved continue-watching progress.
3. Search or filter creators, open a creator profile, follow the creator, and browse
   their series and membership tiers.
4. Open a series page to view ordered episodes and membership-locked content.
5. Open a video player, like or comment on the episode, and periodically save
   playback progress to resume later.
6. Choose a membership tier. Free tiers activate immediately; paid tiers remain
   `pending` until a payment provider confirms them.
7. View active, pending, cancelled, or expired memberships and cancel an active
   or pending membership.

The app does not process payments. A payment provider/webhook must confirm paid
membership records before they become active; pending memberships do not grant
access to members-only videos.

Set `accessLevel` to `members` when creating creator video content to restrict the
player API to viewers with an active membership. It defaults to `free`.

## Endpoints

| Method | Path | Authentication | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | No | Liveness check |
| POST | `/api/auth/register` | No | Register an account |
| POST | `/api/auth/login` | No | Log in |
| GET | `/api/auth/me` | Bearer token | Get the current account |
| GET/PUT | `/api/profile` | Bearer token | Read or save the creator profile |
| GET | `/api/dashboard` | Bearer token | Get creator dashboard totals |
| GET | `/api/community/creators?page=1&limit=20` | Bearer token | Discover creator profiles |
| GET | `/api/community/creators/:creatorId` | Bearer token | View a creator profile |
| POST/GET | `/api/membership-tiers` | Bearer token | Create or list the creator's membership tiers |
| PATCH/DELETE | `/api/membership-tiers/:tierId` | Bearer token | Update or deactivate a tier |
| POST | `/api/videos` | Bearer token | Create a Bunny video |
| PUT | `/api/videos/:id/upload` | Bearer token | Stream raw video bytes to Bunny |
| GET | `/api/videos?page=1&limit=20` | Bearer token | List owned videos |
| GET | `/api/videos/:id` | Bearer token | Get an owned video |
| POST | `/api/videos/:id/views` | Bearer token | Record a video view for analytics |
| DELETE | `/api/videos/:id` | Bearer token | Delete from Bunny and MySQL |
| POST/GET | `/api/series` | Bearer token | Create and list series |
| GET/PATCH/DELETE | `/api/series/:id` | Bearer token | Manage a series |
| POST | `/api/series/:id/lessons` | Bearer token | Add an uploaded video as a lesson |
| DELETE | `/api/series/:id/lessons/:videoId` | Bearer token | Remove a video lesson |
| POST/GET | `/api/community/posts` | Bearer token | Create and list followed creators' posts |
| GET | `/api/community/posts/:id` | Bearer token | Read a post, poll options, and comments |
| POST | `/api/community/posts/:id/comments` | Bearer token | Comment on a post |
| POST | `/api/community/posts/:id/votes` | Bearer token | Vote once in a poll |
| GET | `/api/community/creators` | Bearer token | Discover creator profiles |
| POST/DELETE | `/api/community/creators/:creatorId/follow` | Bearer token | Follow or unfollow a creator |
| GET | `/api/community/members` | Bearer token | List the creator's membership records |
| GET | `/api/earnings?from=YYYY-MM-DD&to=YYYY-MM-DD` | Bearer token | List earnings and source totals |
| GET | `/api/analytics?days=30` | Bearer token | Get audience, engagement, revenue, and content metrics |
| GET/PUT | `/api/viewer/interests` | Bearer token | Read or save onboarding interests |
| GET | `/api/viewer/interest-categories` | Bearer token | List selectable onboarding categories |
| GET | `/api/viewer/home` | Bearer token | Get personalized content and continue watching |
| GET | `/api/viewer/creators` | Bearer token | Discover/search/filter creators |
| GET | `/api/viewer/creators/:creatorId` | Bearer token | View creator, series, and tier overview |
| GET | `/api/viewer/creators/:creatorId/membership` | Bearer token | View membership tiers and current subscription |
| POST | `/api/viewer/creators/:creatorId/membership` | Bearer token | Join a free or paid membership tier |
| GET | `/api/viewer/series/:seriesId` | Bearer token | View episodes and membership lock state |
| GET | `/api/viewer/videos/:videoId` | Bearer token | Get player URL and next episode (if available) |
| POST | `/api/viewer/videos/:videoId/views` | Bearer token | Record a viewer playback event |
| PUT/DELETE | `/api/viewer/videos/:videoId/likes` | Bearer token | Like or unlike a playable video |
| GET/POST | `/api/viewer/videos/:videoId/comments` | Bearer token | Read or add player comments |
| PUT | `/api/viewer/videos/:videoId/progress` | Bearer token | Save playback progress |
| GET | `/api/viewer/memberships?status=active` | Bearer token | View own memberships |
| POST | `/api/viewer/memberships/:membershipId/cancel` | Bearer token | Cancel a pending or active membership |

## cURL requests (PowerShell)

Run these in PowerShell after starting the API. Use `curl.exe` (not the
PowerShell `curl` alias). Register/login first, then paste the returned JWT into
`$token`. IDs such as `$videoId`, `$seriesId`, `$postId`, `$optionId`, and
`$creatorId` come from API responses.

```powershell
$baseUrl = "http://localhost:3000"
$token = "PASTE_JWT_TOKEN_HERE"
```

### Health and authentication

```powershell
curl.exe "$baseUrl/health"

curl.exe -X POST "$baseUrl/api/auth/register" -H "Content-Type: application/json" --data-raw '{"email":"user@example.com","password":"a-long-password"}'

curl.exe -X POST "$baseUrl/api/auth/login" -H "Content-Type: application/json" --data-raw '{"email":"user@example.com","password":"a-long-password"}'

curl.exe "$baseUrl/api/auth/me" -H "Authorization: Bearer $token"
```

### Creator profile and dashboard

```powershell
curl.exe "$baseUrl/api/profile" -H "Authorization: Bearer $token"

curl.exe -X PUT "$baseUrl/api/profile" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"displayName":"Ravi Sharma","bio":"Educator and creator","avatarUrl":"https://example.com/avatar.jpg","category":"Education"}'

curl.exe "$baseUrl/api/dashboard" -H "Authorization: Bearer $token"
```

### Videos and Bunny Stream

```powershell
curl.exe -X POST "$baseUrl/api/videos" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"title":"Introduction to Electronics","description":"Course introduction","category":"Education"}'

curl.exe "$baseUrl/api/videos?page=1&limit=20" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/videos/$videoId" -H "Authorization: Bearer $token"

curl.exe -X POST "$baseUrl/api/videos/$videoId/views" -H "Authorization: Bearer $token"

# Upload the raw bytes from a local file; do not use multipart/form-data.
curl.exe -X PUT "$baseUrl/api/videos/$videoId/upload" -H "Authorization: Bearer $token" -H "Content-Type: application/octet-stream" --data-binary "@C:\path\to\video.mp4"

curl.exe -X DELETE "$baseUrl/api/videos/$videoId" -H "Authorization: Bearer $token"
```

### Series and lessons

```powershell
curl.exe -X POST "$baseUrl/api/series" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"title":"Electronics - Key Concepts","description":"A beginner learning series","category":"Education"}'

curl.exe "$baseUrl/api/series" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/series/$seriesId" -H "Authorization: Bearer $token"

curl.exe -X PATCH "$baseUrl/api/series/$seriesId" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"title":"Electronics - Updated","description":"Updated series description","category":"Education"}'

curl.exe -X POST "$baseUrl/api/series/$seriesId/lessons" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw "{`"videoId`":`"$videoId`",`"position`":1}"

curl.exe -X DELETE "$baseUrl/api/series/$seriesId/lessons/$videoId" -H "Authorization: Bearer $token"

curl.exe -X DELETE "$baseUrl/api/series/$seriesId" -H "Authorization: Bearer $token"
```

### Creator membership tiers

Create a tier using the creator account's token before testing a viewer joining
it. A zero-price tier activates immediately and is useful for local testing.

```powershell
curl.exe -X POST "$baseUrl/api/membership-tiers" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"name":"Fan Club","description":"Support the creator","monthlyAmount":0,"currency":"USD","perks":["Members-only community","Early access to episodes"]}'

curl.exe "$baseUrl/api/membership-tiers" -H "Authorization: Bearer $token"

curl.exe -X PATCH "$baseUrl/api/membership-tiers/$tierId" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"name":"Fan Club Plus","monthlyAmount":4.99,"currency":"USD","perks":["Members-only videos","Early access"]}'

curl.exe -X DELETE "$baseUrl/api/membership-tiers/$tierId" -H "Authorization: Bearer $token"
```

### Viewer app flow

Use a different viewer account from the creator account when following or
joining a membership. Save that account's JWT in `$viewerToken`.

```powershell
$viewerToken = "PASTE_VIEWER_JWT_HERE"

# Onboarding interests and personalized home.
curl.exe "$baseUrl/api/viewer/interest-categories" -H "Authorization: Bearer $viewerToken"

curl.exe -X PUT "$baseUrl/api/viewer/interests" -H "Authorization: Bearer $viewerToken" -H "Content-Type: application/json" --data-raw '{"interests":["Education","Knowledge","Technology"]}'

curl.exe "$baseUrl/api/viewer/interests" -H "Authorization: Bearer $viewerToken"

curl.exe "$baseUrl/api/viewer/home" -H "Authorization: Bearer $viewerToken"

# Discover creators, then open a profile.
curl.exe "$baseUrl/api/viewer/creators?page=1&limit=20&query=Ravi&category=Education" -H "Authorization: Bearer $viewerToken"

curl.exe "$baseUrl/api/viewer/creators/$creatorId" -H "Authorization: Bearer $viewerToken"

curl.exe -X POST "$baseUrl/api/community/creators/$creatorId/follow" -H "Authorization: Bearer $viewerToken"

# View the creator's membership levels and join the selected tier.
curl.exe "$baseUrl/api/viewer/creators/$creatorId/membership" -H "Authorization: Bearer $viewerToken"

curl.exe -X POST "$baseUrl/api/viewer/creators/$creatorId/membership" -H "Authorization: Bearer $viewerToken" -H "Content-Type: application/json" --data-raw "{`"tierId`":`"$tierId`"}"

# Browse episodes and play an uploaded episode.
curl.exe "$baseUrl/api/viewer/series/$seriesId" -H "Authorization: Bearer $viewerToken"

curl.exe "$baseUrl/api/viewer/videos/$videoId" -H "Authorization: Bearer $viewerToken"

curl.exe -X POST "$baseUrl/api/viewer/videos/$videoId/views" -H "Authorization: Bearer $viewerToken"

curl.exe -X PUT "$baseUrl/api/viewer/videos/$videoId/likes" -H "Authorization: Bearer $viewerToken"

curl.exe "$baseUrl/api/viewer/videos/$videoId/comments?page=1&limit=20" -H "Authorization: Bearer $viewerToken"

curl.exe -X POST "$baseUrl/api/viewer/videos/$videoId/comments" -H "Authorization: Bearer $viewerToken" -H "Content-Type: application/json" --data-raw '{"body":"I enjoyed this episode!"}'

curl.exe -X PUT "$baseUrl/api/viewer/videos/$videoId/progress" -H "Authorization: Bearer $viewerToken" -H "Content-Type: application/json" --data-raw '{"positionSeconds":120,"durationSeconds":900}'

curl.exe -X DELETE "$baseUrl/api/viewer/videos/$videoId/likes" -H "Authorization: Bearer $viewerToken"

# View subscriptions and cancel a pending or active membership.
curl.exe "$baseUrl/api/viewer/memberships?status=active" -H "Authorization: Bearer $viewerToken"

curl.exe -X POST "$baseUrl/api/viewer/memberships/$membershipId/cancel" -H "Authorization: Bearer $viewerToken"
```

### Community, creators, and memberships

The `kind` for a community post is `post`, `discussion`, `live_qa`, or `poll`.
Polls require 2-6 `options`; other kinds must omit them or pass an empty array.

```powershell
curl.exe -X POST "$baseUrl/api/community/posts" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"kind":"post","title":"New lesson is live","body":"Check out the latest lesson."}'

curl.exe -X POST "$baseUrl/api/community/posts" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"kind":"discussion","title":"What should we cover next?","body":"Share your ideas."}'

curl.exe -X POST "$baseUrl/api/community/posts" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"kind":"live_qa","title":"Live Q&A","body":"Join the session","liveUrl":"https://example.com/live"}'

curl.exe -X POST "$baseUrl/api/community/posts" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"kind":"poll","title":"Choose the next topic","options":["Circuit basics","Microcontrollers"]}'

curl.exe "$baseUrl/api/community/posts?page=1&limit=20&kind=poll" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/community/posts/$postId" -H "Authorization: Bearer $token"

curl.exe -X POST "$baseUrl/api/community/posts/$postId/comments" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw '{"body":"This was helpful!"}'

curl.exe -X POST "$baseUrl/api/community/posts/$postId/votes" -H "Authorization: Bearer $token" -H "Content-Type: application/json" --data-raw "{`"optionId`":`"$optionId`"}"

curl.exe "$baseUrl/api/community/creators?page=1&limit=20" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/community/creators/$creatorId" -H "Authorization: Bearer $token"

curl.exe -X POST "$baseUrl/api/community/creators/$creatorId/follow" -H "Authorization: Bearer $token"

curl.exe -X DELETE "$baseUrl/api/community/creators/$creatorId/follow" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/community/members" -H "Authorization: Bearer $token"
```

### Earnings and analytics

Earnings and membership endpoints are read-only. A payment provider or webhook
was not specified, so trusted payment events must be written to the `earnings`
and `memberships` tables by your payment integration; clients cannot submit or
alter financial records through this API.

```powershell
curl.exe "$baseUrl/api/earnings" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/earnings?from=2026-01-01&to=2026-12-31" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/analytics?days=7" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/analytics?days=30" -H "Authorization: Bearer $token"

curl.exe "$baseUrl/api/analytics?days=90" -H "Authorization: Bearer $token"
```

Video upload requests must include `Content-Length` and use
`Content-Type: application/octet-stream` or a `video/*` type. The default upload
limit is 5 GiB; set `MAX_VIDEO_UPLOAD_BYTES` to change it. The request body is
streamed, not buffered in memory.
#   v i d e o - s t r e a m i n g  
 