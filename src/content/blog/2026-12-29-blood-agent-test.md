---
title: "I gave AI agents a language they’d never seen"
description: "What happens when AI agents have to build in a programming language that came out after they were trained? This is what helped them, and what it cost."
publishedAt: "2026-12-29T15:30:00-05:00"
source: authored
tags: [ai, agents, research, build]
slug: blood-agent-test
hero: ../../assets/blog/blood-agent-test.png
heroAlt: "The post's title beside bars for time and price, for a large and a small model. Each time bar is solid until the output was right and faded after. A new language takes far longer than a known one, and longest with no manual. The small model's price bars are slivers."
draft: false
---

What happens when you ask an AI agent to build in a programming language it's never seen? I was curious, so I tried it.

The language is Blood. It came out on December 22, 2026, after both my test models, Opus 5.6 and Haiku 5.5, had finished training. On December 29, 2026, I had them write twelve small programs shaped like supply chain work. Some runs got Blood's manual, some only the compiler's error messages, and some Rust, which both models know. All 144 runs ended in a correct program.

Here's what I found:

- **The worked example showed when a program was right.** Every time, the first program to match it was already right on inputs the agent never saw.
- **The error messages taught the language.** Without the manual, agents were refused 14 to 24 times a run, and 98 percent of complaints were gone by the next try.
- **Reading cost more than writing.** With the manual, first-time reading was 67 percent of what Opus cost. Writing was 22.
- **The small model was far cheaper.** Haiku did the same work for 8 percent of the price. The manual cut run time by 42 percent on Opus and 40 on Haiku.

I decided to publish this before the first run, whatever it showed.

## The worked example showed when a program was right

Each task came with one small input and its exact right output, and the build tool told the agent whether its own output matched. I wondered how good a signal that really was. So I rebuilt every program as it stood at two moments, and ran both on hidden inputs the agent had never seen.

On its first run, 127 of 144 programs matched the example. Every one of those was also right on the hidden inputs. The other 17 didn't match, some of them only quick trials, and every one was wrong there too. By the first match, all 144 programs were right.

| Model and way | First match | Whole run | Compiler refusals | Tool calls |
| :-- | --: | --: | --: | --: |
| Opus 5.6, Blood, with manual | 36 s | 80 s | 0 | 32 |
| Opus 5.6, Blood, no manual | 76 s | 2 min 19 s | 16 | 64 |
| Opus 5.6, Rust | 20 s | 24 s | 0 | 8 |
| Haiku 5.5, Blood, with manual | 1 min 38 s | 2 min 14 s | 0 | 22 |
| Haiku 5.5, Blood, no manual | 2 min 04 s | 3 min 42 s | 20 | 82 |
| Haiku 5.5, Rust | 25 s | 36 s | 0 | 8 |

Most agents kept going after that. They made up test cases of their own, and in 75 runs they edited a program that was already right. The time after the match came to 40 percent of the total, and it didn't change any result.

The example also caught something the compiler couldn't. In 11 of its 24 runs without the manual, Opus wrote a program that compiled and then printed its own blanks:

```
{v.name},{v.lines},{money(v.total)}
```

Blood only fills in a value when there's a dollar sign in front of the braces. To the compiler that line was ordinary text, so there was nothing to refuse. The output didn't match the example, though, and the agent went back and fixed it.

Two things to keep in mind. My examples were built to show the awkward cases, like stray spaces, a repeated line and a leap-year February. And every run had one, so I can't tell you how the agents would have done without it.

## The error messages taught the language

Without the manual, the only thing that knew Blood was the compiler. So the agents guessed, were refused and tried again. The first program in one Opus run called `println`, a name from other languages. Blood refused it and suggested its own call:

```
[load] rejected unbound_name: println …
hint: print with `std.sys.Stdio.write_out("hi\n")?` …
```

Every run took 14 to 24 refusals, whichever the model and whatever the job. After 98 percent of them, the next try no longer had that fault.

Messages with a suggested fix didn't do any better than the rest. The fault was gone at the next try 98 percent of the time with a suggestion and 99 percent without. With or without one, 881 of the 882 refusals named the fault and gave its line.

The downside is that an agent starts from nothing every time. All 48 runs without the manual had to learn the same things again.

## Reading cost more than writing

A token is a piece of a word, and it's what models bill by. There are three prices. Text costs a lot the first time a model reads it, very little when it's read again from storage, and most of all when the model writes it.

| Blood runs | Price per million | Tokens, with manual | Share of price | Tokens, no manual | Share of price  |
| :-- | --: | --: | --: | --: | --: |
| Opus 5.6, first read | $8.00 | 55,400 | 67% | 26,500 | 39% |
| Opus 5.6, read again | $0.20 | 358,200 | 11% | 340,100 | 12% |
| Opus 5.6, written | $20.00 | 7,400 | 22% | 13,500 | 49% |
| Haiku 5.5, first read | $0.20 | 67,500 | 32% | 54,600 | 24% |
| Haiku 5.5, read again | $0.01 | 801,200 | 28% | 1,507,000 | 33% |
| Haiku 5.5, written | $0.50 | 32,300 | 40% | 39,600 | 43% |

These are averages per run. "First read" means everything new to the conversation, including what the model itself just wrote. On both models, writing one token costs as much as reading 2.5 for the first time. On Opus, it costs as much as reading 100 again.

So does a manual pay for itself? It does if it saves one written token for every 2.5 it adds to the reading. On Opus it saved one for every 4.8, so the runs were faster but cost more. On Haiku it saved one for every 1.8, which pays. Then four Haiku runs went over 100,000 tokens, where its price is five times as high, and used up the savings.

Storage is what keeps this affordable. An agent sends its whole conversation again at every step, so with the manual Opus reread 358,000 tokens in an average run. That was only 11 percent of the bill. At the published prices, the same Blood runs with nothing stored would have cost 2.7 to 3.8 times as much.

Some of this comes down to a setting. Claude Code stored text for an hour, at twice the plain price of reading. At the five-minute rate, a typical Opus run comes to $0.51 with the manual and $0.47 without, so the gap nearly closes.

## What it all cost

| Model and way | Time | Time vs Rust | List price | Price vs Rust |
| :-- | --: | --: | --: | --: |
| Opus 5.6, Blood, with manual | 80 s | 3.3x | $0.68 | 7.3x |
| Opus 5.6, Blood, no manual | 2 min 19 s | 5.8x | $0.56 | 5.9x |
| Opus 5.6, Rust | 24 s | 1x | $0.09 | 1x |
| Haiku 5.5, Blood, with manual | 2 min 14 s | 3.7x | $0.03 | 6.2x |
| Haiku 5.5, Blood, no manual | 3 min 42 s | 6.2x | $0.04 | 7.8x |
| Haiku 5.5, Rust | 36 s | 1x | under $0.01 | 1x |

Each figure is the middle run of its row, so one slow run can't move it. The two "vs Rust" columns divide a row by the same model's run in Rust. List price is what a run would have cost through the paid API.

- **The language:** Blood took 3.3 to 6.2 times as long as Rust, at 5.9 to 7.8 times the price. It cost more on every task, for both models.
- **The manual:** it was quicker on 12 of 12 tasks for Opus and 11 of 12 for Haiku. With it, all 48 programs matched the example on their first run.
- **The model:** Haiku's 72 runs came to $2.37 at list price. The same 72 on Opus came to $31.44. Haiku took 1.5 to 1.7 times as long, because it wrote about four times as many tokens with the manual, most of them thinking.
- **Small model with the manual, large without:** Haiku with the manual took 2 minutes 14 seconds and $0.03. Opus without it took 2 minutes 19 seconds and $0.56. Task by task, Haiku was quicker on 3 of 12 and cheaper on all 12.

## What I'd do with this

- **Give the agent a worked example with the right output.** Put the awkward cases in it, and say that a match means done.
- **Make your error messages exact.** Name the fault and the line, and an agent can take it from there.
- **Keep the first read short.** Reading it again is nearly free.
- **Try the small model first on small jobs.** That works where you can check the answer, like I could here.
- **Add a manual when time matters.** It was the fastest way through Blood. On the large model, it wasn't the cheapest.

## Every run passed

| Model and way | Passed | First try | Second try | Both tries |
| :-- | --: | --: | --: | --: |
| Opus 5.6, Blood, with manual | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |
| Opus 5.6, Blood, no manual | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |
| Opus 5.6, Rust | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |
| Haiku 5.5, Blood, with manual | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |
| Haiku 5.5, Blood, no manual | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |
| Haiku 5.5, Rust | 24 of 24 | 12 of 12 | 12 of 12 | 12 of 12 |

By kind of job, both models together:

| Kind of job | Blood, with manual | Blood, no manual | Rust |
| :-- | --: | --: | --: |
| Table totals | 12 of 12 | 12 of 12 | 12 of 12 |
| Log scans | 12 of 12 | 12 of 12 | 12 of 12 |
| Record matching | 12 of 12 | 12 of 12 | 12 of 12 |
| Parts trees | 12 of 12 | 12 of 12 | 12 of 12 |

The even scores are why I can compare the costs. They also mean the jobs were too easy to show where the agents break.

## How the test works

The twelve tasks are small jobs shaped like supply chain work: totals from a table, a scan of a text log, records matched across two files, and quantities rolled up a parts tree. Every company, part and number in them is made up.

- **The answers came first.** Two Python solutions, written separately, had to agree on every hidden input before any agent ran.
- **Three ways.** The manual is the set of instructions, examples and built-in guide that Blood ships for coding agents. Without it, an agent had the compiler's messages and nothing else on the language. Rust is the comparison.
- **Two models, two tries.** Each model did every task twice in every way, starting fresh each time.
- **A closed box.** The agent had file tools held to one folder, and a build tool in place of a shell. The programs ran with no network. No agent graded its own work.
- **All or nothing.** A program passed only if it compiled from clean and printed exactly the right output on five hidden inputs, some with thousands of rows.

A run stopped at 100 rounds or 15 minutes. One run didn't count, because a fault in my sandbox hid the manual from an agent that was promised it. I fixed the fault and made the run again.

I'm not the first to wonder about this. [A study of Cangjie](https://arxiv.org/abs/2603.14501), another young language, compared ways of helping models write it. It found that a short syntax reference was the best value among prompts. The best agent scored highest, at ten times the tokens or more.

## What this cannot show

- **Claude tested Claude.** I designed the test and directed Claude, which built the lab, ran it and wrote it up. The tasks, the code and every program are public, so anyone can check.
- **Work without a worked example.** Every run had one.
- **Where the agents break.** These jobs were too easy for that.
- **Exact times and prices.** Four runs went at once, on one PC, on one day. Trust the gaps between rows more than the seconds.
- **A language with nothing familiar in it.** Blood shares words such as `fn`, `let` and `match` with Rust.
- **A system with poor error messages.** Blood's compiler explains itself well.
- **Any other release.** Every figure belongs to Blood 0.0.26, and the language changes almost daily.
- **Large or lasting work.** Each program is a single file that reads text and prints text, and each cell of the test had two tries.

And none of this says you should use Blood for real work today. Its own site calls it early pre-alpha.

## Try it yourself

The tasks, the runner, the grader, one row per run and every program the agents wrote are at [blood-agent-test](https://github.com/AceP2317/blood-agent-test). It says how to run the whole thing again.
