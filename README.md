# After Class — Express.js API

Back end for the CST3144 coursework (student M01136720). Node.js + Express.js with the **native MongoDB driver**; data lives in **MongoDB Atlas**.

## Submitted links

| Item | URL |
| --- | --- |
| [Vue.js App] GitHub repository | https://github.com/Yufan-WEI/after-school-frontend |
| [Vue.js App] GitHub Pages (live app) | https://yufan-wei.github.io/after-school-frontend/ |
| [Express.js App] GitHub repository | https://github.com/Yufan-WEI/after-school-backend |
| [Express.js App] Render route returning all lessons | https://m01136720-after-school.onrender.com/lessons |

## Environment

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Atlas connection string |
| `MONGODB_DB` | Database name, default `after_school` |
| `FRONTEND_ORIGIN` | Origin of the GitHub Pages site, e.g. `https://yufan-wei.github.io` |
| `PORT` | Provided by Render |
| `BIND_HOST` | Defaults to `0.0.0.0` |
| `LESSON_EDIT_KEY` | Optional; when set, direct lesson edits need the `X-Lesson-Edit-Key` header |

## Run locally

```powershell
npm ci
npm run seed
npm start
```

Without MongoDB the API can also run from the seed files: `npm start -- --demo`.

## Routes

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/lessons` | All lessons as JSON. Optional `q` searches topic, location, price and spaces; `teacher` filters by teacher id. |
| GET | `/teachers` | Teachers with their IDs. |
| GET | `/images/:file` | Lesson image; a missing file returns a JSON 404. |
| POST | `/orders` | Saves `{ name, phone, items: [{ lessonId, quantity }] }`. `requestId` is optional and generated when omitted. |
| PUT | `/lessons/:id` | Sets any lesson attribute to any value. With `{ orderId, space }` it confirms an order and takes the spaces in one transaction. |
| GET | `/enrolment/:lessonid` | Number of spaces already purchased for a lesson. |

## Collections

`lesson` (topic, location, price, space, category, description, image, teacherId), `teacher` (firstName, lastName), `order` (name, phone, items, status).
