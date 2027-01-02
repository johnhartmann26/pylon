<img src="assets/icon.svg" width="64" height="64" alt="">

# Deep Ball

Daily NFL trivia. Seven open-ended prompts ("Name an NFL player whose last name is an animal", "Name anyone who played for the Bengals"), most with hundreds of right answers. Obscure answers go farther.

The seven plays are one drive down one long field: each throw starts where the last one landed. You get 3 seconds to read a prompt before the 25-second clock starts (typing starts it early). The ball crosses each tier's line on its way to where it lands, the light fades and the stands empty the farther you get, and the answer boards wait for the final screen. The pacing is modeled on [Krillion](https://krillion.io/).

Every player is **scored before kickoff** by how well known he is, so your yardage is instant, the same for everyone, and never changes after you play.

| Tier | Share of the prompt's answers, most famous first | Yards |
| --- | --- | --- |
| Checkdown | top 3% | 5 |
| Short gain | next 7% | 15 |
| Chunk play | next 15% | 30 |
| Explosive | next 25% | 50 |
| Deep ball | bottom 50%, or no Wikipedia article | 80 (touchdown) |

A global cap keeps household names out of the top tiers in huge pools (top 250 players max out at Short gain, top 1,200 at Chunk play, top 4,000 at Explosive). When several players share a name, the name scores as its best-known holder who fits.

Every day is themed from No. 18 (January 1, 2027) on, after a first one on No. 16: one famous player fits all seven prompts. Every player counts once, because the prompts overlap. (Through No. 18 the theme player was a checkdown every time and could repeat; since then he scores like anyone else, so nothing gives him away.) You get one guess at who he is, for bonus yards. Up to No. 18 it came after the seventh play, for 50. From No. 19 on, "Call your shot" offers it after every play, and it pays less the longer you wait: 200, 150, 100, 75, then 50. It plays like solving the puzzle on a game show: a board of its own after each play, explained the first time it comes up, with a "Solve it?" question before the clock starts so a stray tap costs nothing. Backing out or running out the clock on an early call keeps the guess; a wrong name spends it, and he stays secret until the final screen.

From No. 21 (Monday, January 4) the players follow the week like the New York Times crossword: easiest to name on Monday, hardest on Saturday, Sunday about a Thursday. Only the player gets harder, not the prompts.

Since an early guess pays more, the prompts hone in. From No. 19 on, the first leaves about 300 well-known players who could be the one, then about 85, 27, 7, 3, and by the last only he is left. The players lean modern: most are active or retired recently, with a few older names who are famous off the field too.

A miss always says why: **Real player, doesn't fit** (with his position, teams and years) or **Not found**. One-letter typos are corrected automatically; anything further off, or a last name on its own, gets a "Did you mean?" with the clock stopped. So does a little-known player who would be a miss but sounds like a famous one ("Derrick Carr", a 1991 Ram, asks about Derek Carr). A last name alone plays as typed when five or fewer players ever had it and one clearly fits ("Ingold"), unless he would be a deep ball; those take the full name. Nothing is suggested while typing; common nicknames fold together (Mike = Michael, Bill = William).

## Run

Open `index.html` in a browser. No build step, no server.

```sh
npm test                          # engine + data checks; about two minutes
python3 tools/fetch_pageviews.py         # slow; Wikipedia rate-limits, resumable
python3 tools/fetch_recent_pageviews.py  # young players (rookies lack PFR links in Wikidata)
python3 tools/build_data.py       # rebuilds js/players-data.js from .cache/
```

## Visitor counts

[GoatCounter](https://www.goatcounter.com/) counts visits, without cookies, at deepball.goatcounter.com. `js/app.js` also sends three events: `start` (kickoff), `finish` (seventh play done) and `share` (Copy result tapped). Older puzzles send `archive-start` and so on. Nothing is counted from disk or localhost. To leave your own plays out, open the site once per browser with `#toggle-goatcounter` on the end of the address.

## How fame is measured

`tools/build_data.py` merges every nflverse season roster from 1920 to 2026 into one record per player (33,258 players), maps old team codes to today's franchises (Houston Oilers count for the Titans), and links each player to English Wikipedia through Wikidata's Pro Football Reference ID. Fame blends 60-day Wikipedia pageviews with the number of language editions covering the player, then discounts players with one to three seasons, so a sprinter or actor with a cup of coffee in the league stays a deep cut. Titles whose pageviews haven't been fetched get the median for their edition count.

Hand ratings in `tools/familiarity.csv` (1-5) set each player's band. Anyone with a starter-level season in the last four years (1,500 passing yards, 120 PPR points, 7 sacks, 4 interceptions or 110 tackles, from nflverse season stats) counts as at least a 2, so a productive current player is never a deep ball.

Colleges come from the same rosters. `tools/colleges.csv` folds different spellings of one school together (Louisiana State = LSU), and a player who transferred counts for every school he attended.

Combine numbers come from nflverse's combine file: draft classes since 2000, including pro day numbers for 2021, when there was no combine, and for a few other players. `build_data.py` matches them by Pro Football Reference ID, then by name plus school or position. About 7,100 players have at least one number.

## Data editions

A puzzle keeps the player data it launched with. `index.html` loads `js/players-data-2025.js` for Nos. 1-4, `js/players-data-7.js` for Nos. 5-7, `js/players-data-15.js` for Nos. 8-15 and `js/players-data.js` from No. 16 on. To ship a data update without changing a day already in play, freeze the current file under a new name and add a line to that loader.

## Files

- `js/engine.js`: name lookup, prompt catalogs, the daily lineup, tiering, calendar, share text.
- `js/themes.js`: the themed puzzles, one line each: the player and his seven prompts, in order.
- `js/players-data.js`: generated player table (names, fame, position, franchises, seasons, college).
- `js/app.js`: the UI and the flow of a play. Progress is saved per puzzle in `localStorage`.
- `js/field.js`: the pixel field, drawn on a canvas: camera, throw, landing, confetti.
- `js/sound.js`: synthesized sound effects and the mute setting.
- `tools/`: the data pipeline.

## Prompts

`CATALOG` in `engine.js` holds the prompt families. Each day draws one letter prompt, one team, two quirks (presidents, colors, jobs, animals, matching initials, Mc, short and long surnames, hyphens, Jr./III, journeymen, 15-season careers, kickers and punters, one-season careers), plus one each from team mixes (position on a team, or two teams), people (first names, colleges) and position by decade (1990s on, since puzzle No. 15). Every third day from No. 17 on, a combine prompt (40 time, bench press, vertical, broad jump) stands in for one of the quirks; a miss shows the player's real number. Rotating categories walk a fixed shuffle, so a prompt returns only after the rest of its category has been used. Puzzle No. 1 is `LAUNCH` (2026-12-15).

`js/themes.js` holds 148 themes, enough through May 27, 2027; after that they start over from the first. Since themes took over every day, the draw above only replays earlier puzzles; a theme can use any prompt in `CATALOG`, combine prompts included, plus the extra families in `themeSpecs` (any college, more first names, last-name initials, the 2020s, one-franchise careers, divisions, rookie years, last-name lengths and other broad openers). To add or change themes, edit the cast in `tools/plan_themes.js`, run `node tools/plan_themes.js` (about half a minute) and paste its lines into `js/themes.js`; it picks each player's prompts, orders them from vague to telling, and keeps any prompt from returning within nine days. It plans from `FIRST_DAY` on, so set that past any day already played. Each player has a difficulty from 1 to 6 that suits the weekday he lands on (tests check all of this). Add more before the list runs out: once it starts over, the weekdays no longer line up. Don't add prompts to `CATALOG`: any change there reshuffles the earlier puzzles. Opened from disk or localhost, `index.html?n=20` plays a puzzle before its day.
