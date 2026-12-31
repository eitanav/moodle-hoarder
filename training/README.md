# The exam model

`lib/highlights.js` finds "this will be on the exam" with phrase rules. `lib/classify.js` adds a small linear model for hints said in other words ("על זה אני אוהבת לשאול"). This folder makes and measures its weights, `lib/exam-model.js`. It is not part of the store package.

```
node scripts/train-exam-model.mjs             train, measure, write lib/exam-model.js (about a minute, always the same result)
node scripts/train-exam-model.mjs --dev       choose settings: only lines the model has not seen, and the practice lectures
node scripts/train-exam-model.mjs --measure   measure the model that is in lib/ (add --errors for the list)
```

## The data is invented

No recorded Hebrew lectures were available that may be used for this. **Every labelled sentence here was written for this project**, in the style of Zoom's Hebrew captions; none was said by a real lecturer. So the numbers below show how the detector does on made-up lectures. Real ones will differ, probably for the worse, and the first thing worth doing is to label a few real transcripts (with the lecturer's consent) and add them to `test/`.

- `data/exam|key|task|skip.txt`: hints, as patterns. `{a|b}` picks one, `<t>` is a topic of `topics.txt`, `<do>` something to do, `<d>` a date. The script draws many sentences from each and adds what captions do to speech: fillers, lost words, wrong letters, sentences cut between two subtitles.
- `data/none-*.txt`: ordinary lecture talk, and traps such as "מבחן המציאות", "הבחינה של הנתונים", "הוגשה תביעה". `none-books.txt` is real language, but not lectures of today: 3,000 sentences of public-domain Hebrew works collected by the volunteers of [Project Ben-Yehuda](https://benyehuda.org), and 800 from Michael Faraday's lectures of 1861.
- `test/`: written before the training data and before any tuning, then frozen (`FROZEN.sha256`, checked on every run). `plain.txt` has hints said directly, `segments.txt` hints said indirectly, by someone who had read the rules and avoided their phrases, `lectures.txt` six stretches of about 2.5 minutes with few hints. One author wrote all of it, training data included; sentences that share five words in a row with the test set are left out of training.
  The settings were chosen without it, but it was measured several times on the way, and the first look (too many false alarms) is why more ordinary talk was written and the thresholds went up. Read it as slightly flattering.
- `dev/lectures.txt`: four practice lectures, for looking at mistakes while working.

False alarms were also counted on real speech: 2,883 sentences (5.4 hours) of Knesset protocols from [UD_Hebrew-IAHLTknesset](https://github.com/UniversalDependencies/UD_Hebrew-IAHLTknesset) (IAHLT, CC BY-SA 4.0). That text is not in this folder and nothing was trained on it; half of it was used while choosing the settings. To repeat it, join the `# text = ` lines of its files into one and pass the file as `MH_SPEECH=<file>`.

## Results

Per sentence, precision / recall / F1 in percent; "false" is the number of ordinary sentences flagged per hour.

| | | exam | important | to submit | not on the exam | all | false |
|---|---|---|---|---|---|---|---|
| direct hints (`plain.txt`) | rules | 100 / 50 / 67 | 67 / 100 / 80 | 100 / 60 / 75 | 80 / 80 / 80 | 80 / 71 / 75 | 38.3 |
| direct hints (`plain.txt`) | model | 100 / 60 / 75 | 0 / 0 / 0 | 100 / 80 / 89 | 80 / 80 / 80 | 93 / 50 / 65 | 0.0 |
| direct hints (`plain.txt`) | both | 100 / 70 / 82 | 70 / 88 / 78 | 100 / 80 / 89 | 83 / 100 / 91 | 85 / 82 / 84 | 25.5 |
| direct hints (`plain.txt`) | rules, as shown | 100 / 80 / 89 | 67 / 38 / 48 | 75 / 60 / 67 | 100 / 80 / 89 | 88 / 64 / 74 | 25.5 |
| direct hints (`plain.txt`) | both, as shown | 100 / 70 / 82 | 75 / 38 / 50 | 100 / 80 / 89 | 100 / 100 / 100 | 94 / 68 / 79 | 12.8 |
| indirect hints (`segments.txt`) | rules | 0 / 0 / 0 | 22 / 5 / 8 | 0 / 0 / 0 | 0 / 0 / 0 | 22 / 1 / 3 | 9.5 |
| indirect hints (`segments.txt`) | model | 73 / 32 / 44 | 82 / 36 / 50 | 93 / 74 / 82 | 86 / 19 / 31 | 82 / 36 / 50 | 17.1 |
| indirect hints (`segments.txt`) | both | 73 / 32 / 44 | 71 / 38 / 50 | 93 / 68 / 79 | 86 / 19 / 31 | 78 / 36 / 49 | 19.0 |
| indirect hints (`segments.txt`) | rules, as shown | 0 / 2 / 0 | 25 / 5 / 9 | 0 / 0 / 0 | 0 / 0 / 0 | 25 / 2 / 4 | 7.6 |
| indirect hints (`segments.txt`) | both, as shown | 93 / 36 / 52 | 88 / 36 / 51 | 100 / 68 / 81 | 100 / 19 / 32 | 94 / 36 / 52 | 1.9 |
| lectures (`lectures.txt`) | rules | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0.0 |
| lectures (`lectures.txt`) | model | 60 / 43 / 50 | 0 / 0 / 0 | 100 / 80 / 89 | 0 / 0 / 0 | 78 / 28 / 41 | 8.0 |
| lectures (`lectures.txt`) | both | 60 / 43 / 50 | 0 / 0 / 0 | 100 / 80 / 89 | 0 / 0 / 0 | 78 / 28 / 41 | 8.0 |
| lectures (`lectures.txt`) | rules, as shown | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0.0 |
| lectures (`lectures.txt`) | both, as shown | 100 / 43 / 60 | 0 / 0 / 0 | 100 / 80 / 89 | 0 / 0 / 0 | 100 / 28 / 44 | 0.0 |

Real parliament speech, flagged per hour (nearly all of it wrongly):

| | exam | important | to submit | not on the exam |
|---|---|---|---|---|
| rules | 0.0 | 2.9 | 0.4 | 0.0 |
| model | 2.2 | 1.8 | 0.4 | 0.2 |
| both | 2.2 | 3.5 | 0.7 | 0.2 |

"As shown" joins hints that are close together, as the user sees them; "important" next to "on the exam" becomes part of it, which lowers its own recall there. The sets are small (10 to 50 sentences of a kind), so differences of a few points mean nothing.

What the numbers say: the model finds about a third of the indirect hints, of which the rules find almost none, at a price of a few false alarms per hour; most of what it still misses is of the kind "important". On direct hints it adds little. That is why both are used: the model adds what it is sure of, and overrules a rule only when it is over 95% sure that there is nothing in the sentence.

## How sure it was said

`findHighlights` also gives every hint a certainty by rules: definite, reserved ("maybe", "usually", or only a hint), question (asked, no clear answer) or negative. `certainty/` holds 351 labelled snippets of one to four subtitles, invented as well, by the same author.

```
node training/certainty/eval.mjs heldout --errors      or dev, second, third
```

- `dev.txt` (73) and `heldout.txt` (72) were written before the rules and split by a hash; `second.txt` (40) was written after them, to have something not seen before. `heldout.txt` and `second.txt` are frozen.
- First look, before anything was changed because of it: `heldout.txt` 68 of 72 right (rules alone 66), `second.txt` 32 of 40 right (rules alone 29), 4 of the mistakes calling something definite that was not. **Together 100 of 112, 89%.** That is the number to believe.
- The mistakes of both were then fixed, so today's result (184 of 185) only guards against going backwards. `tests/unit/highlights.test.mjs` checks it, and that nothing is called definite that is not.
- `third.txt` (166) came later, from sentences chosen to trip the rules: a "not" far from the exam, conditions ("if we get to it"), hearsay ("I read that"), wishes, questions without a question mark. The rules of that day called 22 of its 26 reserved hints definite in the first batch. The last batch of 39, written after the first corrections, still had 9 of 16 called definite; since then "X that this will be on the exam" counts as said outright only when X is the lecturer saying it.
