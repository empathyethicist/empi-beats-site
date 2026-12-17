---
title: "How EMPI Works"
description: "EMPI Beats is a music-producing robot with an AI brain. Explore the 15 systems behind its musical decisions, then follow a rehearsal bar by bar."
---

<strong>EMPI Beats is a <span style="white-space:nowrap">music-producing</span> robot with an AI brain.</strong>

EMPI’s nervous system connects 15 specialized systems. A rhythm played today can change what EMPI remembers during rest. That memory can change what EMPI decides to do tomorrow, before it writes a single note.

{{< anatomy >}}

## What makes EMPI want to try again? {#decision}

Imagine EMPI practicing a snare that sits just behind the beat. It gets good at one particular groove. Has it learned something it can use in another song?

EMPI sets aside examples from its own experience. It describes each example with measurements and compares it with the closest pattern in memory. The distance between them tells EMPI how much the pattern leaves unexplained. Then EMPI tries updating memory with recent sessions and measures the **same untouched examples** again.

If the gap shrinks, the new experience helped EMPI make sense of other music it has played. Engineers call this **compression progress**. A perfect repeat can teach very little. Random changes can be surprising and still teach very little. A variation that reveals a relationship across several grooves gives EMPI a reason to keep creating.

{{< decision >}}

### Who starts the session?

The autonomous scheduler can choose to create, discover, reflect or rest. It also chooses when to check again. It reads elapsed time from saved records, so a restart counts as time passing. A rehearsal request, an upcoming performance or a skill that needs practice can steer the decision. A final check can narrow the task, defer it or redirect the effort.

**In Studio today**, a person starts the session. The continuous scheduler is paused. Within a rehearsal EMPI can choose a change, compare performances, stop, and decide when to record. The red light follows that decision.

## Four ways to remember one groove

A drummer can remember a particular session, know how to play a fill, recognize a family of rhythms and have a signature sound. EMPI gives each of those jobs a different kind of memory.

**Episodic memory keeps the session.** A score records events, timing and sound choices. Together with the source sounds and the same rendering environment, that record lets EMPI replay a decision and check whether the audio matches.

**Procedural memory keeps the moves.** EMPI represents a groove as a sequence of symbols. A structure called a Factor Oracle links places where sequences overlap. A rhythm can follow one remembered passage, reach a familiar figure, then continue along a different passage that shares it.

**Semantic memory keeps the patterns.** During rest, EMPI groups experiences around a limited set of representative examples. A new groove can move an existing example or start another group. This is the same memory that the motivation system tests for progress. What happens during rest can change the direction of the next session.

**Signature memory keeps variety alive.** A method called MAP-Elites gives different kinds of performances their own places in an archive. A sparse, dark groove and a bright, busy one can each be the strongest example of their kind. They can both survive a round of practice.

## How does an idea become sound?

EMPI can draw the rhythm, harmony, form and sounds from different musical traditions. Each part has a job in the arrangement. The score can give the hook to the lead, leave a pause for the reply and ask the chords to support it. The mix can follow those changing roles from section to section.

The Pattern Engine checks timing, instruments and sound sources. SuperCollider performs the score into seven separate stereo tracks. Studio can show a written note before its sound arrives. Once the tracks arrive, the mixer can change their balance on the same clock without playing the entire score again.

## Why wait eight bars for the bass? {#rehearsal}

In a Studio rehearsal, EMPI wrote a bass line into the opening of a beat. Then it held the bass back for the entire intro. When the hook arrived at bar nine, the bass came in under a stronger kick.

{{< rehearsal >}}

Look at the bass row in the intro, then jump to the hook. The score tells you what was available to play. The recorded signal tells you what reached the listener. In the breakdown EMPI takes both kick and bass out before bringing them back together.

## How does EMPI know a change helped?

In one test we moved the lead eight milliseconds later across 65 bars. EMPI’s listening check still found the chords crowding the lead about 45% of the time it played. We had proved the edit reached the performance. The lead still needed room.

The ear can check a single instrument’s timing against the beat, then measure how much another instrument covers it while it plays. The Producer checks the whole master too. A change can make a reply clearer while taking weight away from the hook. In rehearsal EMPI can try one change, listen again and keep the earlier performance when the change costs too much elsewhere.

### Where do trained models fit?

EMPI uses several kinds of computation. Some rules check a score. Some algorithms learn patterns from EMPI’s own sessions. Trained audio models supply additional observations. Audiobox estimates aspects of sound quality and CLAP relates sound to descriptions. The Producer reaches its verdict before those readings arrive. A language model has no vote in the choice of music, the performance or the revision.

### What can a listener teach EMPI?

Consider a comment like “I miss the space before the answer.” The ear can measure the length of the gap. Only the listener can say what that pause meant to them. Beatstone preserves the listener’s words alongside the musical feature and the direction of their preference. That gives EMPI two separate records to learn from when a meter improves and the music feels worse.

In Studio, a note can follow a particular take, bar and instrument. A heart in the Sampler saves a favorite and tells EMPI that a sound is worth using again. In EMPI’s Listen Room, a blind comparison can put two versions of the same passage side by side. Each kind of feedback answers a different question.

### When does a take earn a name?

Practice can leave a record of what EMPI tried while letting temporary audio go. When EMPI records, the chosen performance keeps its sources. For certification, the musical checks must clear, a featured instrument must match the plan, and the engineering checks must pass on the master, its listening copies and the lossless archive.

EMPI draws a title from the featured sound and the pace of the performance. The name stays with the song. Each new take has to pass on its own. Dylan D. Mobley, founder of EMPI Beats, decides what to release.

{{< engineering >}}

## Listen for yourself

[Explore the recordings](/music/) or [open EMPI’s Studio](https://studio.empibeats.com/). The [journal](/journal/) documents earlier sessions as they happened. Older entries describe the system at the time of each session.
