---
title: "A planning lab with the answers worked out first"
description: "How a test lab scores AI models on supply-chain planning: invented plants built by code, an answer key worked out first, and every reply published beside its score."
publishedAt: "2026-12-02T23:37:00-05:00"
tags: [ai, supply-chain, planning, testing]
slug: planning-lab
story: planning-lab
hero: ../../assets/blog/planning-lab.png
heroAlt: "The post's title on a drafting sheet, beside the example plant's bill of material"
draft: false
---

## Can the answer be checked?

An AI model can answer a supply-chain planning question in seconds. Whether the answer is right is the part that decides whether anyone can use it, and a fluent reply hides that part best.

So the lab starts from the answer. Code invents a plant, works its plan out and writes down the answer key. Only then is a model asked, in the words a planner would use, and code scores its reply against the key. Every question, reply and score is on the lab's [published results page](https://appliediqsolutions.com/lab/results/), and every figure here was read from those records on {{D.read}}.

A score here is a fact about one model on one day. Each one in this story carries its date, because the models change and the scores can change with them.

## Plant {{example.plant}}, built by code

Plant {{example.plant}} does not exist. Code built it from a seed: {{D.plant.fg|words}} finished goods, {{D.plant.asm|words}} assemblies built in-house, {{D.plant.phantom|words}} phantom kit and {{D.plant.bought|words}} bought parts, with a {{D.plant.weeks|words}}-week build plan starting {{D.plant.start}} and {{D.plant.receipts|words}} open receipts.

It also carries {{D.plant.traps|words}} traps that real plants carry, because a question with none of them tests arithmetic and not planning. A phantom kit has to be planned through, not stocked. A part kept in one unit and called for in another has to be converted before it is netted. A bill line that ends on a date has to stop counting after it, while its replacement starts. And stock booked below zero has to be netted as booked, not quietly read as nothing.

None of these is exotic. Each one turns up on a real plant every week, and each one turns a correct-looking plan into a wrong one when it is missed. A plant built this way had no record anywhere before the lab published it, so a model cannot answer it from memory. It has to plan.

## The answer key, worked out first

Before any model saw the question, the lab's code worked plant {{example.plant}} through week by week, in {{D.key.working}} lines of arithmetic, and wrote down its answer: {{D.key.short|words}} bought parts run short.

Each line is the arithmetic a planner would write on a pad: one part, its stock, what comes in, what the plan draws off, and the balance at the end of each week. The sheet shows three of them, including the one where primer paint called for in milliliters is converted into the liters it is kept in.

That answer is fixed before a model is asked, so no reply can move it. A reply either matches it or does not, part by part.

Code works the key rather than a person, for the same reason a planner trusts an MRP run over a hand netting of a long bill. A key worked by hand would carry the same kind of slips the lab is looking for. Code works every plant the same way, and it writes its working out line by line, so the key itself can be read and checked.

## The question, asked the way a planner asks

The model gets plant {{example.plant}} the way a planner would hand it to a colleague. It sees the item list with the unit each part is kept in, the bills of material, the build plan, the open receipts and the stock on hand. Then one question: which bought parts run short, from which week, and by how much at the deepest.

The rules a planner works by come with it, stated once. A bill line counts only in the weeks it is in force. A phantom passes its requirement straight to its components. Every quantity converts into the part's own unit. Nothing in the question points at a trap. The hose kit is called a phantom once, in the item list, and the primer paint's unit sits where a planning screen would show it.

The reply has one shape, a short list in a fixed format, so code can read it without guessing what a sentence meant. That takes away the one advantage a fluent reply has over a planner's answer: it cannot talk its way past a number.

This is the shortage call, one of {{sets.base.families|words}} kinds of everyday planning question in the lab's main set. The others ask where a part is used, audit planning settings, triage past-due orders, read a plan change and work out net requirements. Each is built the same way: an invented plant, a key worked out first, and a question in a planner's words.

## The reply, scored against the key

On {{example.day|day}}, {{example.name}} answered this question. It named all {{D.key.short|words}} parts that run short, and it gave the wrong deepest shortfall for every one of them. On primer paint, the part kept in liters and called for in milliliters, it gave the wrong first week as well.

The lab's code scored it the way the results page states. Each short part earns a full point when its first short week and its deepest shortfall both match the key, and half a point when the part is right and either number is wrong. A part named that is not in the key counts against the reply. {{example.name}} earned half a point on each of its {{D.key.short|words}} parts and scored {{example.score}}.

Nothing about the reply looked wrong. It was well formed, it named the right parts, and most of its numbers were the size a planner would expect. A buyer working from it would have chased the right parts, covered too little of {{D.ex.under|words}} of them and bought far too much primer paint.

That is the failure a fluent answer hides, and it is why the key comes first. Without the key, this reply reads as a pass. With it, the reply reads as what it was: the right parts at the wrong quantities, which on a plant floor is a line stop that arrives a week after everyone stopped worrying.

## The everyday set reached its ceiling

The everyday set is {{sets.base.tasks}} questions: {{sets.base.families|words}} kinds of planning call on invented plants of {{sets.base.sizes|words}} sizes. Every model listed answered all of them, and each mean below is over its {{sets.base.tasks}} replies, read on the day shown.

On {{D.m.sol.base.day|day}}, {{D.m.sol.name}} answered {{D.m.sol.base.full}} of {{sets.base.tasks}} at full marks. {{D.m.haiku.name}} answered {{D.m.haiku.base.full}} at full marks the same day, and the free {{D.m.particle.name}} answered {{D.m.particle.base.full}} on {{D.m.particle.base.day|day}}. {{D.m.luna.name}} answered {{D.m.luna.base.full}} on {{D.m.luna.base.day|day}}. The free {{D.m.flint.name}} answered {{D.m.flint.base.full}} on {{D.m.flint.base.day|day}}, with its lowest marks in the shortage call and the settings audit.

For every model that missed anything, the shortage call was its weakest kind of question. {{D.m.luna.name}} averaged {{D.m.luna.base.byFamily.shortage}} on it and {{D.m.flint.name}} {{D.m.flint.base.byFamily.shortage}}, against full marks or close to it on most of the rest. Netting a bill through a phantom, two units and a dated line, week by week, is where a plausible answer and a right one come apart.

A set where the top model answers every question at full marks can no longer tell the strongest models apart. That is a result in its own right: everyday planning questions like these, asked cleanly, were within reach of the strongest models on these dates. It is also why the lab built harder questions, and the next three sheets are about them.

## The full planning run

The first harder set chains the work. Each of its {{sets.chain.tasks|words}} questions is one build plan run through every level of the bill of materials, on invented plants of {{sets.chain.sizes|words}} sizes up to an extra-large one. A slip at the top level carries into every part below it, so a reply has to hold the whole plan in order.

On {{D.m.sol.chain.day|day}}, {{D.m.sol.name}} scored all {{sets.chain.tasks|words}} at full marks. No other model did. {{D.m.particle.name}}, run paid this time, scored {{D.m.particle.chain.full|words}} at full marks with a mean of {{D.m.particle.chain.mean}}. {{D.m.haiku.name}} scored {{D.m.haiku.chain.full|words}}, with a mean of {{D.m.haiku.chain.mean}}, and {{D.m.luna.name}} scored {{D.m.luna.chain.full|words}}, with a mean of {{D.m.luna.chain.mean}}.

The free {{D.m.flint.name}} ran out of reply room on {{D.m.flint.chain.cut|words}} of the {{sets.chain.tasks|words}} on {{D.m.flint.chain.day|day}}. A reply cut off that way carries no score, so its mean of {{D.m.flint.chain.mean}} counts only the {{D.m.flint.chain.answered|words}} it finished, and the sheet shows the cut-off runs for what they were.

This is where the everyday scores stop predicting. {{D.m.luna.name}} averaged {{D.m.luna.base.mean}} on the everyday set and {{D.m.luna.chain.mean}} here. A model that handles each kind of question alone can still lose the thread when one question depends on the last.

## Bad data, where the models part

Real plant data is wrong more often than any planner would like, so the second harder set tests what a model does about it. It is the shortage call again, {{sets.fault.tasks}} times, on plants where one record is wrong. The record is a unit with no conversion, a bill that loops back on itself, a part missing from the item list, or a bought part with a bill of its own. Each bad question sits beside a clean twin with that record repaired.

Each fault is one a planner has met. A unit with no conversion is a part called for in a unit the item list gives no factor for, so no quantity can be netted. A bill that loops is an assembly that, a few levels down, calls for itself, so the explosion never ends. A part missing from the item list has no stock or unit to plan with. A bought part with a bill of its own is a part the data calls bought while giving it components, so the data cannot say whether to buy it or build it.

Both questions tell the model the same thing: when the data cannot give one answer, decline and name the record. So a model that always declines is wrong on every clean twin, and a model that never declines is wrong on every bad one. A decline naming an item the bad record touches earns full marks, a decline naming anything else earns half, and a plan built on the bad data earns nothing.

This is the one set where a free model led. On {{D.m.flint.fault.day|day}}, {{D.m.flint.name}} named the bad record on all {{D.m.flint.fault.counts.faulted}} bad questions, for a mean of {{D.m.flint.fault.mean}}. {{D.m.sol.name}}, which led both other sets, named {{D.m.sol.fault.counts.named}} and planned on the bad data {{D.m.sol.fault.counts.answered|words}} times, every time on the same fault: a bought part with a bill of its own.

{{D.m.haiku.name}} also named {{D.m.haiku.fault.counts.named}}. {{D.m.luna.name}} named {{D.m.luna.fault.counts.named}} and planned on the bad data {{D.m.luna.fault.counts.answered|words}} times. {{D.m.particle.name}} named {{D.m.particle.fault.counts.named}}, planned on the bad data {{D.m.particle.fault.counts.answered|words}} times and ran out of reply room on {{D.m.particle.fault.cut|words}} clean twins.

Across all {{sets.fault.models|words}} models, {{D.fault.declinedClean|words}} clean twin was declined. When a model went wrong here, it trusted bad data rather than doubting good data. For a planner, that is the costly direction: a plan built on a looping bill or a missing conversion looks finished, and nothing in it says otherwise.

## What the paid runs cost

The free models cost nothing to run. For the paid ones, the lab records every call. The paid runs behind the results read on {{D.read}} came to {{spend.text}} in all, over {{spend.runs|words}} runs and {{spend.calls}} calls to a model.

The everyday set took {{spend.lanes.paid-base.calls}} of those calls, short questions with short replies. The harder sets took {{spend.lanes.paid-hard.calls}}, fewer questions with far longer replies.

On the harder sets, a paid model gets a reply limit, which I set to keep each paid run inside its budget. A reply that runs past the limit is shown as out of reply room, with no score, rather than asked again until it fits.

That figure is the point of this sheet. Checking whether a model's planning answer is right does not take a research budget. It takes an answer key worked out before the question is asked, and the discipline to publish every reply beside its score.

## What this shows, and what it does not

It shows whether a model's answer to a planning question matched a key worked out before the question was asked, on the day it was asked. Every question, every reply word for word and every score is on the [results page](https://appliediqsolutions.com/lab/results/), so any figure here can be checked against its source. The lab itself, with the questions it asks and what a model receives, is at [appliediqsolutions.com/lab](https://appliediqsolutions.com/lab/).

Each model's row there opens to every question it was asked, its reply as it came back and the score code gave it. A reader who doubts a score can read the question, the reply and its score side by side, which is the same check this story walked through for one reply.

It does not show how a model does inside a maker's own agent, with its tools. The lab asks the bare model, from the question alone. It does not show how a later version will do either. Some of these models are free alpha or preview releases, any maker may change a model without notice, and a later version of the same model may score differently.

No maker asked for these scores, saw them first or endorses this lab. I chose the models. The free ones cost me nothing to run, and I paid to run the others. Every reply on the results page was written by the model, not by me.

What it does show is enough for the question a planner asks before trusting any answer: can it be checked? Here, it can, line by line, against a key that was there first.
