# Voices: characters who speak without words

A project's voices speak made-up syllables, the "talking" of characters in games that show their words as text: a `voice` layer says
syllables you write, a `babble` layer a line of text in any language, a `blips` layer the same line as a tone a character, a `bank` gives a
game syllables to play while any text appears, and a `call` is a creature's grunt or cry. Read this before writing one.

**The first rule: every voice is a character's, stylized on purpose.** Small or big, cute, gruff, eerie or mechanical, a voice here is made
for a game's character and never imitates a real person or a game's own voice; nothing here makes intelligible speech or sings. A voice
left to its defaults is already such a character, and the [roles](#starting-points-for-roles) are starting points for others: copy the
nearest and change it for the character.

## Contents

1. [A voice](#a-voice)
2. [Starting points for roles](#starting-points-for-roles)
3. [A voice layer](#a-voice-layer)
4. [A line of text (`babble`)](#a-line-of-text-babble)
5. [Blips (`blips`)](#blips-blips)
6. [A bank of syllables (`bank`)](#a-bank-of-syllables-bank)
7. [Creature calls (`call`)](#creature-calls-call)
8. [How it is made](#how-it-is-made)
9. [Reading what you made](#reading-what-you-made)
10. [Sources](#sources)

## A voice

Name voices once, under the project's `voices`, and give each to the layers that speak with it:

```json
"voices": {
  "mira":  {"kind": "human", "size": 0.75, "pitch": 290, "range": 8, "rate": 9.5, "breath": 0.2},
  "ogre":  {"kind": "human", "size": 1.5, "pitch": 80, "range": 4, "rate": 6.5, "rough": 0.6},
  "zib":   {"kind": "critter", "size": 0.4, "pitch": 620, "rate": 11},
  "unit7": {"kind": "robot", "pitch": 140, "range": 0}
}
```

| Field | Default (`human`, `critter`, `robot`, `whisper`) | What it does |
|---|---|---|
| `kind` | `human` | `human`: voiced vowels and consonants. `critter`: the same, smaller and quicker by default. `robot`: a buzz instead of the glottal pulse, the pitch stepping from syllable to syllable and the resonances changing in short steps. `whisper`: breath alone through the tract, no pitch |
| `size` | 0.8, 0.5, 1, 1 | the vocal tract's length against an adult man's (about 17 cm), chosen for the character. Every resonance and its width is divided by it, as when a voice is scaled to another speaker's size (Smith and Patterson 2005). What the numbers mean: 1 is that man's, about 0.85 a woman's and 0.75 a child's, 0.3 to 0.6 a small creature's, 1.3 to 2 a giant's. A tract longer than an adult's gets more resonances below the same top frequency |
| `pitch` | by kind and size | the middle of the voice in Hz (40 to 1500). Without it: 130 Hz divided by size squared, within 50 to 1200 (about 203 Hz at a person's default size; a robot 120). For reference, adult men speak near 130 Hz, women near 220 and children near 240 (Hillenbrand et al. 1995) |
| `range` | 7, 8, 0, 3 | semitones (0 to 24) the pitch moves within a line |
| `rate` | 9, 10, 8, 7 | syllables a second (1 to 15). For reference only: people reading aloud average about 6.6 syllables a second, from about 4.3 to 9.1 across speakers (Coupé et al. 2019), and adults read text shown whole at about 18 letters a second (Brysbaert 2019; text shown piece by piece, as a dialogue box shows it, was not in that review). At 9, babble shows about 12 letters a second of short words, with their spaces and marks, and about 20 of long ones |
| `breath` | 0.05, 0.1, 0, 1 | aspiration noise beside the voicing (0 to 1): a breathy voice above 0.3 |
| `rough` | 0 | 0 to 1: more jitter of each period's length and shimmer of its height; above 0.5 every other period lower, a subharmonic an octave down (a growl) |

A field a voice leaves out takes its kind's default. The defaults are this skill's choice for a game's characters, not measures of real
speakers: a light person-like voice, quicker than people speak (games' voices run with their text), with a lively pitch line.

What reads as size: the tract's length first, then the pitch, which adds to it most for a large voice. In Smith and Patterson's tests a long
tract with a low pitch was heard as a tall speaker and a short one with a high pitch as a small one, and an unusual pairing (a low pitch
with a short tract) was still heard consistently, as a small man. Across many species a low, rough call goes with a large animal and a
threat, a high, tonal one with a small one and appeasement (Morton 1977; Ohala's "frequency code", 1984 and 1996); how far that reaches
into human speech is debated (Grawunder and Winter), so take it as a starting point for a character, not a rule.

## Starting points for roles

Six starting points, each a voice and, where it has its own, a dialect: copy the nearest, rename it and change it for the character.

```json
{
  "dialects": {
    "sprite_talk": {"consonants": ["m", "p", "b", "w"], "vowels": "aei", "syllables": 12},
    "brute_talk": {"consonants": ["b", "d", "g", "z", "v"], "vowels": "aou", "syllables": 12},
    "machine_talk": {"consonants": ["p", "t", "k", "b", "d", "g"], "vowels": "aeiou", "syllables": 12}
  },
  "voices": {
    "sprite": {"kind": "critter", "size": 0.45, "pitch": 560, "range": 8, "rate": 10, "dialect": "sprite_talk"},
    "hero": {"kind": "human", "size": 0.8, "range": 7, "rate": 9, "breath": 0.05},
    "elder": {"kind": "human", "size": 0.9, "pitch": 150, "range": 5, "rate": 6.5, "breath": 0.3, "rough": 0.2},
    "brute": {"kind": "human", "size": 1.4, "pitch": 95, "range": 4, "rate": 7, "rough": 0.4, "dialect": "brute_talk"},
    "ghost": {"kind": "whisper", "size": 1.1, "rate": 5.5},
    "machine": {"kind": "robot", "size": 0.9, "pitch": 150, "rate": 8, "dialect": "machine_talk"}
  }
}
```

| Role | What makes it | Why |
|---|---|---|
| `sprite` | small, high and quick; only the consonants of the lips, `m p b w`, with `a e i` | small and high for a small, friendly creature (the frequency code above); made-up names with consonants of the lips, read, were chosen as softer, and by Japanese speakers as cuter (Kumagai 2020) |
| `hero` | the defaults written out: a light person-like voice in the default dialect | this skill's choice |
| `elder` | slower and breathier, a little rough | this skill's choice |
| `brute` | big, low, rough and slower; the voiced stops and fricatives, `b d g z v`, with `a o u` | big and low for a large, threatening character (the frequency code); voiced stops and fricatives go with larger, heavier, stronger characters in the names of a game's creatures (Kawahara, Noto and Kumagai 2018) |
| `ghost` | a whisper, slow | this skill's choice |
| `machine` | a robot's level buzz, stops only | this skill's choice |

The vowels, the paces and every amount are this skill's choice. The sources studied names, not speech: made-up names shown in writing
and judged by speakers of Japanese and English (Kumagai), and a game's existing creature names set beside the creatures' sizes (Kawahara,
Noto and Kumagai). Their sounds in made-up speech are this skill's analogy, and they tie sounds to size and softness, not a cast to an order.
`examples/wayside-inn-voices.json` makes an innkeeper and a guard from the hero and the brute, beside a sprite and a wolf.

## A voice layer

```json
{"source": {"type": "voice", "voice": "mira", "syllables": ["ma", "ri", "o", ",", "ta", "ki", "su", "."]}}
```

- `syllables`: each a consonant or none, then a vowel. Vowels: `a e i o u`. Consonants: stops `p t k` (voiceless) and `b d g`; fricatives
  `f s sh` and `v z`; `h`; nasals `m n`; `l r`; glides `w y`. `","` pauses for one and a half syllables, `"."` for three.
- `notes` (optional): semitones from the voice's pitch, one a syllable (pauses take none). Without them the line falls slowly, each
  syllable steps within the voice's `range`, and the syllable before a phrase's end falls and lasts longer.
- The layer's length is its syllables' (and a short release), so leave `length` out. Each syllable lasts 1 / `rate`, a little longer or
  shorter by a draw from its own text and place, so a line always sounds the same; its consonant takes a share by its kind.
- Variants move the pitch (`vary.pitch_cents`) and the pace (`vary.time_pct`); the jitter, shimmer and breath differ by the variant's
  seed. A voice is not looped, and its layer takes no `pitch` or `vibrato` (the voice and its notes set them). A line lasts at most 30 s
  with its longest variant: split a longer one into sounds.

## A line of text (`babble`)

```json
"dialects": {"elvish": {"consonants": "soft", "vowels": "aei", "syllables": 12}},
"voices": {"mira": {"size": 0.75, "pitch": 290, "dialect": "elvish"}},
"sounds": [{"id": "mira_greeting", "category": "voice", "layers": [
  {"source": {"type": "babble", "voice": "mira", "text": "你好！今天要買什麼？", "emotion": "happy"}}]}]
```

The text may be in any language and any script, mixed too; no language is listed anywhere. Each character counts by what kind it is:

- A character that is a syllable or a word in its writing (Han characters, kana, Hangul blocks and the other wide characters of East Asian
  writing) is one syllable; a small kana (ゃ, ュ, ッ) joins the one before it and a long-vowel mark (ー) lengthens it.
- Letters of any alphabet (Latin, Cyrillic, Greek, Arabic, Hebrew, Devanagari, Thai...) make words, and a word becomes about one syllable for
  every two and a half letters, at least one, so that a long word speaks longer. An apostrophe or a hyphen inside a word joins it, as do
  Armenian's question, exclamation and emphasis marks, which stand over a vowel inside the word (the phrase is then not said as a question).
- A digit is one syllable; a space is a short gap; punctuation is a pause, longer where a sentence ends (Unicode's sentence-ending marks,
  full-width ones such as `！？。` among them, and `…`); a run of marks (`?!`, `……`) is one pause, the strongest. Before the first word, a
  mark or a space takes no time (a line that opens with a quotation mark or a bracket starts at once).
- Emoji, symbols and anything else are silent and take the time of what comes before them. A line with nothing to say (only punctuation,
  spaces or emoji) is refused, since a silent file would stop the level step.

Each syllable unit is said as one of its dialect's syllables, drawn by a hash of the dialect and the unit's text, so a word always sounds the
same in one dialect (in any case: `Hello` and `hello` alike), a doubled character (`哈哈`, `666`) repeats its syllable, and a changed character
changes only its own. A dialect is a set of consonant-vowel syllables (`soft` consonants `m n l r w y` sound gentle, `hard` ones, the stops
and fricatives, harsh); voices of one people can share one, so that they seem to speak the same language. Without one, a voice speaks the
project's dialect named `default`, if it has one, or else the default dialect, `{"consonants": "soft", "vowels": "aeiou", "syllables": 12}`,
soft and small by this skill's design: its consonants are sonorants, a feature Kumagai (2022) found in made-up names that Japanese speakers,
reading them, judged cute (the `soft` set itself is this skill's grouping), and a small set keeps a voice's lines alike. A dialect's `syllables` is the most it holds: it holds what its consonants and vowels make, if that is
fewer (the six soft consonants with five vowels make 30). A field a named dialect leaves out takes the default's (`{"syllables": 24}` is
24 soft syllables): write `"consonants": "all"` for every consonant, or `"hard"` for the stops and fricatives alone.

The line's prosody, this skill's choice: each syllable lasts 1 / `rate`, a little longer or shorter by a draw from its text, longer before a
phrase's end; the pitch falls slowly over each phrase and steps within the voice's `range`; a statement's last syllable falls and a
question's rises (`question`: `rise`, `fall` or `level`; in many languages a yes-no question rises, though not in all, Grawunder and Winter);
an exclamation sits higher and moves wider. `emotion` moves the pace, the pitch, its range, the breath and the roughness, and sets the
sound's default `trim_db`:

| `emotion` | Pace | Pitch | Range | Breath, rough | `trim_db` | Pauses |
|---|---|---|---|---|---|---|
| `neutral` | 1 | 0 | 1 | | 0 | 1 |
| `happy` | 1.08 | +2 semitones | 1.4 | | +1 | 0.9 |
| `angry` | 1.12 | +1.5 | 1.3 | rough +0.25 | +3 | 0.85 |
| `sad` | 0.82 | -2 | 0.6 | breath +0.1 | -3 | 1.4 |
| `afraid` | 1.12 | +3 | 0.8 | breath +0.1 | -1 | 1 |
| `tender` | 0.85 | -1 | 0.8 | breath +0.15 | -3 | 1.2 |

The directions follow what Juslin, Laukka and Bänziger (2018) found in many recordings of real and acted speech (happiness, fear and anger
higher in pitch than sadness; happiness and anger wider and louder in their changes; anger faster and brighter; sadness slower, with longer
pauses) and, for happiness, Kamiloğlu, Fischer and Sauter's review (2020); tenderness, which neither measures, is soft, slow and low by this
skill's choice. How far each goes is this skill's choice. The level step brings every file to the set's loudness, so an emotion's
loudness lives in `trim_db`: it shows against the other sounds levelled with it (rendered together, or held at one `level.target_lufs`); a
line rendered alone is brought to the level like any sound.

**The timing table.** Each render records, for each variant, when every character of the text starts and ends, in frames of the final file
(the layer's `start`, the variant's stretch and the file's tidy ending applied): `resolved.json` holds it under the variant's `timing`, and an
export writes `<file>.timing.json` beside each file, moved by any delay its codec adds (measured for Ogg and MP3; WAV and FLAC add none):

```json
{"file": "mira_greeting_01.ogg", "rate": 48000, "shift_frames": 0,
 "graphemes": [{"text": "你", "cp": [0, 1], "u16": [0, 1], "start": 0, "end": 7200}, ...],
 "syllables": [{"syllable": "li", "start": 0, "end": 7200}, ...]}
```

`graphemes` are the characters a reader sees (a letter with its accents, an emoji with its modifiers, a flag), each with its offsets in the
text as written, in code points (`cp`: Python, GDScript) and in UTF-16 units (`u16`: C#, JavaScript), so that a game indexes its own string:
show each character once the playback position reaches its `start` (the table runs in the text's order, and every `start` lies on a
frame the file has). In Godot, `get_playback_position() * 48000` against `start`; the export
makes no randomizer for a timed line, because the game must play the file whose table it reads. The audition page shows the line in a
dialogue box and reveals it by this table as each clip plays (each version by its own, in "previous, then this"). A node that reveals a
line in a game (Godot 4):

```gdscript
extends Node
# Reveals a line as its file plays: each character once the playback reaches its start, by the export's timing file.

@export var player: AudioStreamPlayer              # its stream: the line's file, such as res://sfx/mira_greeting_01.wav
@export var label: Label
@export_file("*.json") var timing := ""            # the file's timing table, such as res://sfx/mira_greeting_01.wav.timing.json

var _graphemes: Array = []

func say() -> void:
	_graphemes = JSON.parse_string(FileAccess.get_file_as_string(timing))["graphemes"]
	label.text = "".join(_graphemes.map(func(g): return g["text"]))
	label.visible_characters = 0
	player.play()

func _process(_delta: float) -> void:
	if _graphemes.is_empty():
		return
	if not player.playing:                         # the file has ended: the whole line
		label.visible_characters = -1
		_graphemes = []
		return
	var frame := (player.get_playback_position() + AudioServer.get_time_since_last_mix()) * 48000.0
	var shown := 0
	for g in _graphemes:
		if g["start"] > frame:
			break
		shown = int(g["cp"][1])                     # code points, as visible_characters counts them
	label.visible_characters = shown
```

A timed line takes no Surge XT effects
(their delay would show the text before the voice; the chain's `room` and `delay` keep the direct sound and are fine), is not looped, and a
sound speaks one line.

## Blips (`blips`)

```json
{"id": "mira_blips", "category": "voice", "layers": [
  {"source": {"type": "blips", "voice": "mira", "text": "Hello, traveller!", "wave": "triangle"}}]}
```

One short tone for each character a reader sees, as the text would appear in a dialogue box: every letter, wide character and digit sounds;
a small kana joins the tone before it and a long-vowel mark lengthens it; a space (and an apostrophe or hyphen inside a word) is a silent
beat, punctuation a silent pause, longer at a sentence's end; emoji and symbols are silent. A letter's or a digit's beat lasts 1 / (`rate`
x 2.5) of a second, and a character that babble says as one syllable (a Han character, a kana, a Hangul block) a syllable's, 1 / `rate`, a
long-vowel mark adding 0.8 of it, so over a line of words a voice's blips take about as long as its babble in any script (a run of digits
goes quicker: a digit is a letter's beat in blips and a syllable in babble). Each tone is the voice's
`pitch` and a step within a quarter of its
`range` either way, drawn from the character itself, so a letter always sounds the same; it sounds for 60 % of its beat (at most 120 ms,
also in a slowed variant),
rising in 2 ms and falling over its last 40 %. `wave`: `square` (the default), `pulse`, `triangle`, `saw` or `sine`. `emotion` moves the
pace, pitch and range and sets `trim_db` as for babble; there is no `question`. The timing table is babble's, its `syllables` the tones
with the text each sounds. All of this, the tones' lengths and shapes included, is this skill's choice after what games do: a short tone
a character, spaces and punctuation silent, a small variation in pitch.

## A bank of syllables (`bank`)

```json
{"id": "mira_bank", "category": "voice", "bank": {"voice": "mira", "emotion": "happy", "count": 12}}
```

A sound that is a bank instead of layers: `count` (at most 64; every syllable of the voice's dialect unless given, and a larger count
goes round the dialect again) syllables of the voice's dialect, one a variant, each a beat of the voice's `rate` and a short release after it (so syllables a beat apart overlap by the
release; the players below let a few sound at once), at its pitch moved by `emotion` and a step drawn from the syllable. A game plays one while each letter of any text appears, so a bank serves lines nobody rendered. Its variants are its syllables
(give `count`, not `variants`); `vary`, `chain` and `trim_db` work as for any sound (its emotion's trim is the default), and it is never
looped. In `match` mode the level step brings every syllable to the set's level; in `peak` mode a bank's syllables are first matched in
loudness among themselves and then take one gain together, so that one after another they sound alike in both. Surge XT effects go on
layers, not on a bank; its chain's `room` and `delay` are there.

The export lists the bank with what a game needs: `"bank": {"voice", "emotion", "count", "dialect", "syllables", "rate", "pitch_hz",
"pauses_s": {"space", "pause", "end"}}`, `syllables` the bank's own, one a variant in order (a count larger than its dialect repeats them), `rate` its syllables a
second and `pauses_s` the seconds a space, a comma and a sentence's end hold. For Godot the export makes the bank's `AudioStreamRandomizer` (`<id>.tres`), which plays a random variant each time, never the same
one twice in a row when it has two or more (a bank that goes round its dialect again holds a syllable in two variants, so a syllable may
follow itself). A node that plays a bank while a `Label` draws its text, one syllable a letter (Godot 4.0 and later):

```gdscript
extends Node
# Plays a voice bank one syllable a letter while a Label draws its text. Set rate and pauses from the export's manifest; the defaults
# are a neutral bank's of a voice given only its name.

signal syllable_played(index: int)

@export var bank: AudioStream                # the bank's randomizer, such as res://sfx/mira_bank.tres
@export var rate := 9.0                      # its syllables a second: the manifest's bank.rate
@export var pauses := {"space": 0.0333, "pause": 0.1667, "end": 0.3333}    # the manifest's bank.pauses_s
@export var label: Label

var _player := AudioStreamPlayer.new()
var _line := 0                               # the line being said: a new one stops the last
var _sounding := RegEx.create_from_string("^[\\p{L}\\p{Nd}]$")    # a letter of any script or a decimal digit, by Unicode's categories

func _ready() -> void:
	_player.stream = bank
	_player.max_polyphony = 4
	add_child(_player)

func say(text: String) -> void:
	_line += 1
	var mine := _line
	_player.stop()                                # the last line's syllable too
	if label:
		label.text = text
		label.visible_characters = 0
	for i in text.length():
		if mine != _line:
			return                                   # the next line has begun
		if label:
			label.visible_characters = i + 1
		var c := text[i]
		if c in " \t\n\u00a0\u2009\u202f\u3000":                         # a space, a new line, a no-break or ideographic space
			await get_tree().create_timer(pauses["space"]).timeout
		elif c in ",;:、，\u060c\u061b\uff1b\uff1a\uff64":
			await get_tree().create_timer(pauses["pause"]).timeout
		elif c in ".!?…。！？\u061f\u06d4\u0964\u0965\uff61\uff0e":
			await get_tree().create_timer(pauses["end"]).timeout
		elif _sounding.search(c):
			_player.play()
			syllable_played.emit(i)
			await get_tree().create_timer(1.0 / rate).timeout
		# anything else (a carriage return, an accent or tone mark that combines, quotation marks, brackets, symbols) shows at once, silent
```

The same method in C# (Godot 4 .NET, `using System.Text;` for `Rune`), on a node whose `_player` plays the bank's randomizer and whose
`Rate`, `Pauses` and `Label` are set as above:

```csharp
int _line;                                             // the line being said: a new one stops the last

public async void Say(string text)
{
    int mine = ++_line;
    _player.Stop();                                    // the last line's syllable too
    Label.Text = text;
    Label.VisibleCharacters = 0;
    int shown = 0;
    foreach (Rune r in text.EnumerateRunes())          // a character as Godot counts one (a code point), not a UTF-16 unit
    {
        if (mine != _line) return;                     // the next line has begun
        Label.VisibleCharacters = ++shown;
        string c = r.ToString();
        double wait = c == "\r" ? 0 : Rune.IsWhiteSpace(r) ? Pauses["space"] : ",;:、，\u060c\u061b\uff1b\uff1a\uff64".Contains(c) ? Pauses["pause"]
            : ".!?…。！？\u061f\u06d4\u0964\u0965\uff61\uff0e".Contains(c) ? Pauses["end"] : Rune.IsLetterOrDigit(r) ? -1 : 0;      // 0: a mark or a symbol, shown at once
        if (wait < 0) { _player.Play(); wait = 1.0 / Rate; }
        if (wait > 0) await ToSignal(GetTree().CreateTimer(wait), SceneTreeTimer.SignalName.Timeout);
    }
}
```

And on the web, with the bank's files decoded into `AudioBuffer`s (`bank`), a random one each letter and never the same twice running:

```js
let speaking = 0, sounding = null;                      // the line being said and its syllable: a new line stops both
async function say(context, bank, rate, pauses, text, show) {
  const mine = ++speaking;
  if (sounding) { try { sounding.stop(); } catch (e) { /* over already */ } sounding = null; }
  const wait = (s) => new Promise((done) => setTimeout(done, s * 1000));
  let shown = '', last = -1;
  show(shown);                                          // a line starts empty, and an empty one stays so
  for (const c of text) {
    if (mine !== speaking) return;                      // the next line has begun
    show(shown += c);
    if (c === '\r') continue;                             // a Windows line break waits once, at its \n
    if (/\s/.test(c)) { await wait(pauses.space); continue; }
    if (',;:、，\u060c\u061b\uff1b\uff1a\uff64'.includes(c)) { await wait(pauses.pause); continue; }
    if ('.!?…。！？\u061f\u06d4\u0964\u0965\uff61\uff0e'.includes(c)) { await wait(pauses.end); continue; }
    if (!/[\p{L}\p{Nd}]/u.test(c)) continue;             // marks that combine, fractions, quotation marks and symbols show at once, silent
    let k = Math.floor(Math.random() * bank.length);
    if (bank.length > 1 && k === last) k = (k + 1) % bank.length;
    last = k;
    const source = context.createBufferSource();
    source.buffer = bank[k];
    source.connect(context.destination);
    source.start();
    sounding = source;
    await wait(1 / rate);
  }
}
```

On the audition page a bank's card has a box for any line: it is played as the code above plays it, a syllable a letter at the voice's
pace with a space, a pause and a sentence's end silent for their time, and the line is revealed as it goes. What is typed stays in the page:
it is not kept or put in the feedback.

In all three, a letter of any script or a decimal digit of any script (full-width ones too), by Unicode's categories, plays a syllable; a
space, a no-break or ideographic space or a new line waits as a space (a Windows line break once), a pause mark and a sentence's end wait
their own time, and an accent or tone mark that combines with its letter, fractions, quotation marks, brackets, underscores and other
symbols show at once and say nothing. Each counts a character as Godot's `visible_characters` does, a code point. The marks that wait are
the commas, semicolons and colons, and the sentence ends, of Latin, Chinese and Japanese (their halfwidth and full-width forms too), Arabic
and Urdu, and Devanagari writing; babble pauses at every punctuation mark of any script, so for a game in another script add its marks to
the two strings. A line said while another is under way (the player moves the dialogue on) stops the other where it is, its syllable too,
and an empty line leaves the text empty.

What games do about a sound for every letter (practice, not a rule): skip spaces and punctuation, play a syllable every second letter when
the text runs fast, and vary the pitch a little.

## Creature calls (`call`)

```json
{"id": "zib_hurt", "category": "voice", "layers": [{"source": {"type": "call", "voice": "zib", "call": "hurt"}}]}
```

A short call in a voice: `idle`, `alert`, `attack`, `hurt` or `death`. Across many birds and mammals, a hostile animal's call is low, harsh
and rough and a fearful or appeasing one's high and tonal (Morton 1977, as Ohala restates him); the calls take those directions, and their
shapes and amounts are this skill's choice:

| `call` | Shape | Voice | `trim_db` |
|---|---|---|---|
| `idle` | two soft `mu`, the second a little lower | its pitch, slower, breathier | -4 |
| `alert` | a short `wa-a-a` that rises and falls | 2 semitones up, a little rough | -1 |
| `attack` | `ga-a-a`, falling | 7 semitones down, rough 0.9 (a growl), breathier | +2 |
| `hurt` | `a-a-a` from 9 semitones above its pitch down to it | 5 semitones up, rough | 0 |
| `death` | `o-o-u-u` falling 11 semitones and fading | slower, rough, breathy | -1 |

A call's shape is its own and it goes at the voice's `rate`, so a quicker voice calls shorter; variants move its pitch and pace as for any
voice layer. A call is not a timed line: it may take Surge XT
effects (`surge_fx`), which suit a monster.

## How it is made

A pulse of glottal flow each period (opening as half a cosine over 40 % of the period and closing as a quarter of one over 16 %, a
trigonometric pulse after Rosenberg's model as Kreiman et al. 2015 describe it, two times and an amplitude; the fractions are this
skill's choice), its length and height a little uneven
(jitter and shimmer), with aspiration noise riding on its open phase; through a cascade of resonators, each
y(n) = A x(n) + B y(n-1) + C y(n-2) with C = -exp(-2 pi BW T), B = 2 exp(-pi BW T) cos(2 pi F T) and A = 1 - B - C (Klatt 1980), whose
frequencies and bandwidths move between targets a millisecond apart. A nasal adds a resonance and an antiresonance; fricatives and the
bursts of stops sound through a parallel set of resonators tuned to the cavity in front of the constriction, and a bypass for `f`, `v`,
`p`, `b`; what leaves the lips is the first difference of the flow (the radiation). Klatt held his coefficients for 5 ms; here they are
held for each millisecond.

| Part | Values and source |
|---|---|
| Vowels at size 1 | the means of 45 adult men (Hillenbrand et al. 1995), F1 F2 F3 in Hz: `i` 343 2323 3001, `e` 476 2090 2692, `a` 756 1309 2535, `o` 498 910 2459, `u` 380 992 2355; F4 also theirs; bandwidths from Klatt's Table II; F5 4500 Hz, where a uniform tube has it. These are one language's vowels (American English, whose `u` is fronted), named so here |
| Consonants | Klatt 1980, Table III: their loci (the formants they move from), bandwidths, and which resonances their noise excites at what level |
| Levels | Klatt's: a sonorant or nasal 10 dB under its vowel, a voiced fricative's voicing 13 dB under; the aspiration of a voiceless stop and of `h`, this skill's choice |
| Timing | a consonant takes about 0.3 to 0.42 of its syllable; a stop's closure about half of that, its burst 8 ms; a pause, a phrase's lengthening (1.3) and the release: this skill's choices |

The line's level is set by the render's level step like any sound's. A minute of voice renders in about two seconds.

## Reading what you made

You cannot hear the voice. `sfx.py readout` reads it like any sound: its bands over time, its strongest harmonics as tonal lines and its
sudden rises (a stop's burst, a syllable after a pause) as events. The voice's own tests check that each vowel's resonances lie where they
are set, that the pitch follows its notes and that no click falls where vowels join. A stop's burst is a short click by nature: in a sound
of another category the check may name it (`click`); that is the consonant, not a fault of the join. A whisper has no pitch you hear: the
tonal lines readout lists for it are the tract's resonances, rung by its breath (its pitch sounds only in its blips, though a change of it
draws the breath of its lines anew).

## Sources

- Brysbaert, M. (2019). How many words do we read per minute? A review and meta-analysis of reading rate. *Journal of Memory and Language* 109, 104047.
- Coupé, C., Oh, Y. M., Dediu, D. and Pellegrino, F. (2019). Different languages, similar encoding efficiency: Comparable information rates across the human communicative niche. *Science Advances* 5(9), eaaw2594.
- Grawunder, S. and Winter, B. The Frequency Code: (re-)evaluating its use. Conference on phonetic universals, Max Planck Institute for Evolutionary Anthropology, Leipzig (abstract).
- Hillenbrand, J., Getty, L. A., Clark, M. J. and Wheeler, K. (1995). Acoustic characteristics of American English vowels. *Journal of the Acoustical Society of America* 97(5), 3099-3111. The vowel means here are from their data's descriptive statistics (`vowdata.ds`), read from the copy at https://github.com/santiagobarreda/hillenbrand_et_al_1995 (hosted with Jim Hillenbrand's permission).
- Juslin, P. N., Laukka, P. and Bänziger, T. (2018). The mirror to our soul? Comparisons of spontaneous and posed vocal expression of emotion. *Journal of Nonverbal Behavior* 42(1), 1-40.
- Kamiloğlu, R. G., Fischer, A. H. and Sauter, D. A. (2020). Good vibrations: A review of vocal expressions of positive emotions. *Psychonomic Bulletin & Review* 27, 237-265.
- Kawahara, S., Noto, A. and Kumagai, G. (2018). Sound symbolic patterns in Pokémon names. *Phonetica* 75(3), 219-244.
- Klatt, D. H. (1980). Software for a cascade/parallel formant synthesizer. *Journal of the Acoustical Society of America* 67(3), 971-995.
- Kreiman, J., Garellek, M., Chen, G., Alwan, A. and Gerratt, B. R. (2015). Perceptual evaluation of voice source models. *Journal of the Acoustical Society of America* 138(1), 1-10.
- Kumagai, G. (2020). The pluripotentiality of bilabial consonants: The images of softness and cuteness in Japanese and English. *Open Linguistics* 6(1).
- Kumagai, G. (2022). What's in a Japanese kawaii 'cute' name? A linguistic perspective. *Frontiers in Psychology* 13, 1040415.
- Morton, E. S. (1977). On the occurrence and significance of motivation-structural rules in some bird and mammal sounds. *The American Naturalist* 111, 855-869.
- Ohala, J. J. (1984). An ethological perspective on common cross-language utilization of F0 of voice. *Phonetica* 41, 1-16.
- Ohala, J. J. (1996). Ethological theory and the expression of emotion in the voice. *Proceedings of ICSLP 96*, Philadelphia.
- Rosenberg, A. E. (1971). Effect of glottal pulse shape on the quality of natural vowels. *Journal of the Acoustical Society of America* 49, 583-590.
- Smith, D. R. R. and Patterson, R. D. (2005). The interaction of glottal-pulse rate and vocal-tract length in judgements of speaker size, sex, and age. *Journal of the Acoustical Society of America* 118(5), 3177-3186.
