# AdeRai

**A fitness coach that remembers you.**

AdeRai is an AI coach that knows your goals, your equipment, your sore knee and what you did last Tuesday. It reads your Garmin data, plans your training, and changes the plan when you're not recovered (or if you're just not feeling it).

The name comes from Ade Rai, the Indonesian bodybuilder and fitness influencer. This project isn't affiliated with him tho.

![The coach opens with what it knows, and shows the numbers behind it](docs/chat.png)

## The idea

**Evolve the harness, not the model.**

When an agent gives a poor answer, the usual fix is a bigger model. AdeRai keeps the model small and improves everything around it: what it remembers, what it sees before it answers, which tools it has, and which mistakes code won't let it make.

## What it does

**Dashboard.** Sleep, HRV, heart rate, training load and estimated FTP, each compared with your own usual range.

![Dashboard](docs/dashboard.png)

**Calendar.** A 14-day plan built around your goals and your week. Slept badly? Today gets easier, and it tells you why. You can always keep the original.

![Calendar](docs/calendar.png)

<sub>All screenshots show a made-up athlete.</sub>

## How memory works

The design is inspired by [MemCurrent](https://www.databricks.com/blog/memcurrent-designing-persistent-memory-production-agents) from Databricks: keep the raw history, keep separate notes the agent can edit, and tidy those notes in the background.

![AdeRai's memory: episodes, facts and notes, gathered before every reply](docs/memory.svg)

- **Episodes** are past conversations, searchable by meaning and by word.
- **Notes** are what the coach knows about you, organised like files and stored in Postgres.
- **Facts** are exact numbers, such as rides and lifted sets. They come from the database, never from the model's memory.
- **Dreaming** runs after a quiet half hour. It adds what was missed, merges duplicates and corrects old notes.

AdeRai adds one step of its own: **Gather**. Instead of waiting for the agent to search, code hands it the relevant facts before every reply.

Some rules are too important to leave to a model, so code enforces them:

- Dreaming can't remove an injury.
- A note picked up in the background must quote something you said.
- A new training plan can't put two hard days in a row.
- When you ask it to forget something, it is taken out of your notes, goals, journal, calendar and the past chats the coach can search.

## What's next

The goal is to see how far a small model can go when only the harness improves.

- [ ] Run the full comparison on Gemini, the model the app uses
- [ ] Give opinions without changing the plan until asked
- [ ] Apply all of the plan's safety rules to changes made in chat
- [ ] Publish the evaluation, so anyone can repeat it

## Built with

Next.js 16, AI SDK 7, Supabase (Postgres and pgvector), Gemini and the Garmin Personal API.

## Run it

You need Node 22+, Docker and the Supabase CLI.

```bash
npm install
supabase start
cp .env.example .env.local
supabase migration up
npm run dev
```

Before the last step, fill in `.env.local`: a [Gemini API key](https://aistudio.google.com/apikey), the keys from `supabase status`, and your email as `GARMIN_USER_EMAIL`. Garmin is optional. Then open http://127.0.0.1:3000.

`npm test` runs everything against local Supabase and a fake Gemini, so it needs no API key.

**There is no sign-in.** AdeRai is built for one person and only answers on your own computer. Add sign-in before you deploy it.

## Privacy

Sharing training data with Gemini is off by default. If you turn it on with `SHARE_TRAINING_WITH_AI=yes`, the coach sends activity numbers, but never locations, activity names or times of day. Sleep and HRV are only described in words, such as "lower than usual". Your chat messages and notes always go to Gemini, because it writes the replies.

## Where to look in the code

| File | What it does |
|---|---|
| `src/lib/coach.ts` | The coach's rules and its 8 tools |
| `src/lib/gather.ts`, `recall.ts` | What the coach is given before it answers |
| `src/lib/memory.ts`, `files.ts` | Notes: save, correct, delete, search |
| `src/lib/dream.ts`, `dream-rules.ts` | The background clean-up and its limits |
| `src/lib/forget.ts` | Takes a topic out everywhere |
| `src/lib/plan-rules.ts`, `planner.ts` | Training plans and recovery changes |
| `src/lib/ai.ts` | Model choice, the only file tied to Gemini |
