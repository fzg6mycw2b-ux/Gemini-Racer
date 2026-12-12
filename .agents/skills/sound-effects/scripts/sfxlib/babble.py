"""Babble: a line of text in any language spoken as the syllables of a made-up one, and the table that times each character of the text.

From text to units, by what kind of character each one is (Unicode's data, as Python's unicodedata gives it), so that no language is listed:
- A character that is a syllable or a word in its writing (East Asian wide characters: Han, kana, Hangul and the like) is one unit; a small kana
  joins the unit before it, and a long-vowel mark lengthens it.
- Letters of any alphabet form words; a word becomes about one unit per 2.5 letters (at least one), its letters shared among them in order.
- A digit is one unit. A space is a short gap. Punctuation is a pause, longer at the end of a sentence (Unicode's Sentence_Terminal set, and the
  ellipses); a run of marks is one pause, the strongest. Anything else (emoji, symbols) has no sound, and takes the time of what comes before it.

Characters are graphemes, what a reader sees as one: a base with its combining marks, joiners, variation selectors and emoji modifiers, and a
pair of regional indicators (a flag), and an Indic conjunct (a consonant, a virama and the consonant it links, in the six scripts whose
viramas Unicode lists) - an approximation of Unicode's UAX #29 written down here, since Python's library has none. The units are
found on the text normalized to NFC (the same text typed two ways sounds the same); the table's characters and offsets are those of the text as
written, in code points and in UTF-16 units, so that a game indexes its own string.

A unit's syllable is drawn from its dialect's syllables by SHA-256 of the dialect and the unit's text (casefolded), so a word always sounds the
same in one dialect, and a doubled character repeats its syllable. The line's prosody - its pace, its pitch line, its pauses and its emotion -
is this skill's choice, its directions from the sources named in references/voices.md."""
import hashlib
import unicodedata

from . import voice

# Unicode 15.1, PropList.txt, Sentence_Terminal (the version of Python's unicodedata here). Data of the Unicode Character Database,
# Copyright (c) 1991-2026 Unicode, Inc., under the Unicode License v3 (LICENSES/Unicode-3.0.txt)
SENTENCE_TERMINALS = (
    (0x0021, 0x0021), (0x002E, 0x002E), (0x003F, 0x003F), (0x0589, 0x0589), (0x061D, 0x061F), (0x06D4, 0x06D4), (0x0700, 0x0702), (0x07F9, 0x07F9),
    (0x0837, 0x0837), (0x0839, 0x0839), (0x083D, 0x083E), (0x0964, 0x0965), (0x104A, 0x104B), (0x1362, 0x1362), (0x1367, 0x1368), (0x166E, 0x166E),
    (0x1735, 0x1736), (0x17D4, 0x17D5), (0x1803, 0x1803), (0x1809, 0x1809), (0x1944, 0x1945), (0x1AA8, 0x1AAB), (0x1B5A, 0x1B5B), (0x1B5E, 0x1B5F),
    (0x1B7D, 0x1B7E), (0x1C3B, 0x1C3C), (0x1C7E, 0x1C7F), (0x203C, 0x203D), (0x2047, 0x2049), (0x2E2E, 0x2E2E), (0x2E3C, 0x2E3C), (0x2E53, 0x2E54),
    (0x3002, 0x3002), (0xA4FF, 0xA4FF), (0xA60E, 0xA60F), (0xA6F3, 0xA6F3), (0xA6F7, 0xA6F7), (0xA876, 0xA877), (0xA8CE, 0xA8CF), (0xA92F, 0xA92F),
    (0xA9C8, 0xA9C9), (0xAA5D, 0xAA5F), (0xAAF0, 0xAAF1), (0xABEB, 0xABEB), (0xFE52, 0xFE52), (0xFE56, 0xFE57), (0xFF01, 0xFF01), (0xFF0E, 0xFF0E),
    (0xFF1F, 0xFF1F), (0xFF61, 0xFF61), (0x10A56, 0x10A57), (0x10F55, 0x10F59), (0x10F86, 0x10F89), (0x11047, 0x11048), (0x110BE, 0x110C1),
    (0x11141, 0x11143), (0x111C5, 0x111C6), (0x111CD, 0x111CD), (0x111DE, 0x111DF), (0x11238, 0x11239), (0x1123B, 0x1123C), (0x112A9, 0x112A9),
    (0x1144B, 0x1144C), (0x115C2, 0x115C3), (0x115C9, 0x115D7), (0x11641, 0x11642), (0x1173C, 0x1173E), (0x11944, 0x11944), (0x11946, 0x11946),
    (0x11A42, 0x11A43), (0x11A9B, 0x11A9C), (0x11C41, 0x11C42), (0x11EF7, 0x11EF8), (0x11F43, 0x11F44), (0x16A6E, 0x16A6F), (0x16AF5, 0x16AF5),
    (0x16B37, 0x16B38), (0x16B44, 0x16B44), (0x16E98, 0x16E98), (0x1BC9F, 0x1BC9F), (0x1DA88, 0x1DA88))
ELLIPSES = {'\u2026', '\u2025', '\u22ef', '\ufe19', '\ufe30'}     # ..., .., the midline ellipsis, the vertical forms of the first two:
                                                                   # a sentence's end here too (this skill's choice)
QUESTIONS = {'?', '？', '؟', '⁇', '⁈', '⁉', '‽', '﹖', '⸮', '՞', '፧', '܉'}
EXCLAMATIONS = {'!', '！', '‼', '﹗', '⁈', '⁉', '‽', '՜', '߹'}
SMALL_KANA = set('ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿｧｨｩｪｫｬｭｮｯ')
LONG_MARKS = {'ー', 'ｰ'}                         # the long-vowel marks of katakana, full and half width
JOINERS = {"'", '\u2019', '\u02bc', '-', '\u2010', '\u2011',    # inside a word they join, they do not pause: apostrophes, hyphens,
           '\u055b', '\u055c', '\u055e'}                          # and Armenian's emphasis, exclamation and question marks, which stand
                                                                   # over a vowel inside the word (its phrase is not made a question)
LETTERS_PER_UNIT = 2.5
LONG_FACTOR = 0.8                  # a long mark adds this much of a syllable
GAP, PAUSE, END = 0.3, 1.5, 3.0    # a space, a pause and a sentence's end, in syllables of the voice's rate (this skill's choice)
QUESTION_SHAPES = ('rise', 'fall', 'level')

# Emotions: the directions of each change follow the cue trends Juslin, Laukka and Banziger (2018, Table 3) report (happiness, fear and anger
# higher in pitch than sadness; happiness and anger wider in range and louder in their changes; anger faster and brighter; sadness slower, with
# longer pauses) and, for happiness, Kamiloglu, Fischer and Sauter (2020); tenderness, which neither covers, follows the plan's soft, slow and low.
# The amounts are this skill's choice. trim_db is the sound's default level against the set (the level step keeps it).
EMOTIONS = {
    'neutral': {'rate': 1.0, 'pitch': 0.0, 'range': 1.0, 'trim_db': 0.0, 'breath': 0.0, 'rough': 0.0, 'pause': 1.0},
    'happy': {'rate': 1.08, 'pitch': 2.0, 'range': 1.4, 'trim_db': 1.0, 'breath': 0.0, 'rough': 0.0, 'pause': 0.9},
    'angry': {'rate': 1.12, 'pitch': 1.5, 'range': 1.3, 'trim_db': 3.0, 'breath': 0.0, 'rough': 0.25, 'pause': 0.85},
    'sad': {'rate': 0.82, 'pitch': -2.0, 'range': 0.6, 'trim_db': -3.0, 'breath': 0.1, 'rough': 0.0, 'pause': 1.4},
    'afraid': {'rate': 1.12, 'pitch': 3.0, 'range': 0.8, 'trim_db': -1.0, 'breath': 0.1, 'rough': 0.0, 'pause': 1.0},
    'tender': {'rate': 0.85, 'pitch': -1.0, 'range': 0.8, 'trim_db': -3.0, 'breath': 0.15, 'rough': 0.0, 'pause': 1.2},
}
DEFAULT_DIALECT = {'consonants': 'soft', 'vowels': 'aeiou', 'syllables': 12}       # soft and small: references/voices.md says why


class BabbleError(ValueError):
    """A line that cannot be spoken."""


def _terminal(c):
    o = ord(c)
    return any(a <= o <= b for a, b in SENTENCE_TERMINALS) or c in ELLIPSES


def _extends(c):
    o = ord(c)
    return (unicodedata.category(c) in ('Mn', 'Me', 'Mc') or 0xFE00 <= o <= 0xFE0F or 0xE0100 <= o <= 0xE01EF or 0x1F3FB <= o <= 0x1F3FF
            or 0xE0020 <= o <= 0xE007F or o in (0x200C, 0x200D))


def _regional(c):
    return 0x1F1E6 <= ord(c) <= 0x1F1FF


# Unicode 15.1, DerivedCoreProperties.txt, Indic_Conjunct_Break: the viramas that link a conjunct (Linker) and the consonants they link
# (Consonant), in Devanagari, Bengali, Gujarati, Oriya, Telugu and Malayalam, for UAX #29's rule GB9c. Data of the Unicode Character
# Database, Copyright (c) 1991-2026 Unicode, Inc., under the Unicode License v3 (LICENSES/Unicode-3.0.txt)
CONJUNCT_LINKERS = frozenset((0x094D, 0x09CD, 0x0ACD, 0x0B4D, 0x0C4D, 0x0D4D))
CONJUNCT_CONSONANTS = (
    (0x0915, 0x0939), (0x0958, 0x095F), (0x0978, 0x097F), (0x0995, 0x09A8), (0x09AA, 0x09B0), (0x09B2, 0x09B2), (0x09B6, 0x09B9),
    (0x09DC, 0x09DD), (0x09DF, 0x09DF), (0x09F0, 0x09F1), (0x0A95, 0x0AA8), (0x0AAA, 0x0AB0), (0x0AB2, 0x0AB3), (0x0AB5, 0x0AB9),
    (0x0AF9, 0x0AF9), (0x0B15, 0x0B28), (0x0B2A, 0x0B30), (0x0B32, 0x0B33), (0x0B35, 0x0B39), (0x0B5C, 0x0B5D), (0x0B5F, 0x0B5F),
    (0x0B71, 0x0B71), (0x0C15, 0x0C28), (0x0C2A, 0x0C39), (0x0C58, 0x0C5A), (0x0D15, 0x0D3A))


def _consonant(c):
    o = ord(c)
    return any(lo <= o <= hi for lo, hi in CONJUNCT_CONSONANTS)


def _conjoins(cluster, c):
    """GB9c: a consonant after a consonant, a linking virama and nothing but combining marks or a zero-width joiner (Indic_Conjunct_Break's
    Extend, near enough) stays in that character: a conjunct such as Hindi's 'kya' is one."""
    if not _consonant(c):
        return False
    linked = False
    for ch in reversed(cluster):
        if ord(ch) in CONJUNCT_LINKERS:
            linked = True
        elif _consonant(ch):
            return linked
        elif not (ch == '\u200d' or unicodedata.combining(ch)):
            return False
    return False


def _hangul(c):
    """The character's Hangul_Syllable_Type: 'L', 'V' or 'T' (a conjoining letter), 'LV' or 'LVT' (a block), or None."""
    o = ord(c)
    if 0x1100 <= o <= 0x115F or 0xA960 <= o <= 0xA97C:
        return 'L'
    if 0x1160 <= o <= 0x11A7 or 0xD7B0 <= o <= 0xD7C6:
        return 'V'
    if 0x11A8 <= o <= 0x11FF or 0xD7CB <= o <= 0xD7FB:
        return 'T'
    if 0xAC00 <= o <= 0xD7A3:
        return 'LV' if (o - 0xAC00) % 28 == 0 else 'LVT'
    return None


HANGUL_JOINS = {('L', 'L'), ('L', 'V'), ('L', 'LV'), ('L', 'LVT'), ('LV', 'V'), ('LV', 'T'), ('V', 'V'), ('V', 'T'), ('LVT', 'T'), ('T', 'T')}


def graphemes(text):
    """The text cut into what a reader sees as one character (see the module's notes)."""
    out, i, n = [], 0, len(text)
    while i < n:
        j = i + 1
        if text[i] == '\r' and j < n and text[j] == '\n':
            j += 1
        elif _regional(text[i]) and j < n and _regional(text[j]):
            j += 1
        else:
            while j < n and (_hangul(text[j - 1]), _hangul(text[j])) in HANGUL_JOINS:     # a block written as its letters
                j += 1
        while j < n and _extends(text[j]):
            j += 2 if text[j] == '\u200d' and j + 1 < n else 1             # a joiner takes the character after it in
        while j < n and _conjoins(text[i:j], text[j]):                      # a conjunct goes on with the consonant its virama links
            j += 1
            while j < n and _extends(text[j]):
                j += 2 if text[j] == '\u200d' and j + 1 < n else 1
        out.append(text[i:j])
        i = j
    return out


def kind(grapheme):
    """What a grapheme is to the rule: 'wide', 'small', 'long', 'letter', 'joiner', 'digit', 'space', 'end', 'pause' or 'silent'."""
    base = unicodedata.normalize('NFC', grapheme)[:1] or grapheme[:1]
    cat = unicodedata.category(base)
    if base.isspace() or cat in ('Zs', 'Zl', 'Zp'):
        return 'space'
    if base in SMALL_KANA:
        return 'small'
    if base in LONG_MARKS:
        return 'long'
    if base in JOINERS:
        return 'joiner'
    if _terminal(base):
        return 'end'
    if cat.startswith('P'):
        return 'pause'
    if cat.startswith('N'):
        return 'digit'
    if cat.startswith('L'):
        return 'wide' if unicodedata.east_asian_width(base) in ('W', 'F') else 'letter'
    return 'silent'


def pieces(text, each=False):
    """The line as pieces in order: a unit {'unit': its NFC casefolded text, 'graphemes': [i...], 'long': marks}, a gap {'gap'}, a pause
    {'pause': its strongest mark, 'end': bool}; each with the indices of the graphemes it covers ('graphemes') and of silent ones it carries
    ('silent'). With `each` (blips), every letter is a unit of its own and a joiner inside a word a gap. Returns (graphemes, pieces)."""
    gs = graphemes(text)
    kinds = [kind(g) for g in gs]
    out, word = [], []

    def flush():
        if not word:
            return
        letters = [i for i in word if kinds[i] == 'letter']
        count = max(1, round(len(letters) / LETTERS_PER_UNIT))
        bounds = [round(len(letters) * k / count) for k in range(count + 1)]
        starts = [0] + [word.index(letters[bounds[k]]) for k in range(1, count)] + [len(word)]     # a joiner goes with the letters before it
        for k in range(count):
            chunk = letters[bounds[k]:bounds[k + 1]]
            out.append({'unit': unicodedata.normalize('NFC', ''.join(gs[i] for i in chunk)).casefold(), 'graphemes': word[starts[k]:starts[k + 1]],
                        'long': 0, 'silent': []})
        word.clear()

    for i, (g, k) in enumerate(zip(gs, kinds)):
        if k == 'letter':
            word.append(i)
            if each:
                flush()
            continue
        if each and k == 'joiner' and out and 'unit' in out[-1] and i + 1 < len(gs) and kinds[i + 1] == 'letter':
            out.append({'gap': True, 'graphemes': [i], 'silent': []})                    # a beat of its own, as a typewriter shows it
            continue
        if k == 'joiner' and word and i + 1 < len(gs) and kinds[i + 1] == 'letter':
            word.append(i)
            continue
        flush()
        if k == 'joiner':
            k = 'pause'
        if k in ('wide', 'digit') or (k == 'small' and not (out and 'unit' in out[-1])):
            out.append({'unit': unicodedata.normalize('NFC', g).casefold(), 'graphemes': [i], 'long': 0, 'silent': []})
        elif k == 'small':
            out[-1]['graphemes'].append(i)
            out[-1]['unit'] += unicodedata.normalize('NFC', g).casefold()
        elif k == 'long' and out and 'unit' in out[-1]:
            out[-1]['graphemes'].append(i)
            out[-1]['long'] += 1
        elif k == 'space':
            if out and 'gap' in out[-1]:
                out[-1]['graphemes'].append(i)
            elif out and 'pause' in out[-1]:
                out[-1]['silent'].append(i)                                # a space after a pause adds nothing to it
            else:
                out.append({'gap': True, 'graphemes': [i], 'silent': []})
        elif k in ('end', 'pause'):
            end = k == 'end'
            mark = unicodedata.normalize('NFC', g)[:1]                     # its base character: an emoji's variation selector set aside
            if out and 'gap' in out[-1]:                                   # "word ." : the space before the mark joins its pause
                gap = out.pop()
                out.append({'pause': mark, 'end': end, 'graphemes': gap['graphemes'] + [i], 'silent': gap['silent']})
            elif out and 'pause' in out[-1]:
                prev = out[-1]
                prev['graphemes'].append(i)
                if end or not prev['end']:
                    if end and not prev['end'] or _stronger(mark, prev['pause']):
                        prev['pause'] = mark
                    prev['end'] = prev['end'] or end
            else:
                out.append({'pause': mark, 'end': end, 'graphemes': [i], 'silent': []})
        else:                                                              # silent, or a long mark with nothing before it
            if out:
                out[-1]['silent'].append(i)
            else:
                out.append({'gap': True, 'graphemes': [], 'silent': [i], 'lead': True})
    flush()
    return gs, out


def _stronger(mark, than):
    """Of two sentence ends, a question or an exclamation marks the phrase more than a full stop does."""
    rank = lambda m: 2 if m in QUESTIONS else 1 if m in EXCLAMATIONS else 0
    return rank(mark) > rank(than)


def sounding(text):
    """Whether the line has a unit to say."""
    return any('unit' in p for p in pieces(text)[1])


def dialect_syllables(spec, name):
    """The syllables of a dialect: its consonants ('soft', 'hard', 'all' or a list, '' for a bare vowel) with its vowels, `syllables` of them
    drawn by SHA-256 of its seed (its name unless it gives one), the same on every system."""
    spec = dict(DEFAULT_DIALECT, **(spec or {}))
    consonants = spec['consonants']
    consonants = (voice.SOFT if consonants == 'soft' else voice.HARD if consonants == 'hard' else
                  voice.CONSONANTS if consonants == 'all' else tuple(consonants))
    pairs = sorted({c + v for c in consonants for v in spec['vowels']})
    seed = str(spec.get('seed', name))
    pairs.sort(key=lambda s: hashlib.sha256(f'{seed}\x1f{s}'.encode('utf-8')).hexdigest())
    return pairs[:max(1, int(spec['syllables']))]


def syllable_of(unit, name, syllables):
    """The syllable a unit says in a dialect: drawn by SHA-256 of the dialect's name and the unit's text."""
    digest = hashlib.sha256(f'{name}\x1f{unit}'.encode('utf-8')).digest()
    return syllables[int.from_bytes(digest[:8], 'big') % len(syllables)]


def with_emotion(settings, emotion):
    """A voice's settings as the emotion moves them (pace, pitch level, range, breath and roughness), kept within the voice's limits."""
    e = EMOTIONS[emotion]
    out = dict(settings)
    for key, value in (('rate', settings['rate'] * e['rate']), ('pitch', settings['pitch'] * 2 ** (e['pitch'] / 12)),
                       ('range', settings['range'] * e['range']), ('breath', settings['breath'] + e['breath']), ('rough', settings['rough'] + e['rough'])):
        lo, hi = voice.LIMITS[key]
        out[key] = min(max(float(value), lo), hi)
    return out


def _unit_draw(*parts):
    digest = hashlib.sha256('\x1f'.join(str(p) for p in parts).encode('utf-8')).digest()
    return int.from_bytes(digest[:8], 'big') / 2 ** 64


def plan(text, settings, dialect_name, syllables, emotion='neutral', question='rise'):
    """(items for voice.lay_out, the pieces they come from, the voice as the emotion moves it): each unit's syllable, its length (a little
    longer or shorter by a draw from its text and place, longer for a long mark and before a phrase's end) and its note, a pitch line falling
    slowly over each phrase, stepping within the range, falling at a statement's end and rising at a question's (by `question`), an exclamation
    higher and wider; pauses by their kind, longer or shorter by the emotion."""
    gs, ps = pieces(text)
    if not any('unit' in p for p in ps):
        raise BabbleError('the line says nothing: it holds no letter, character or digit to speak (only punctuation, spaces or symbols)')
    v = with_emotion(settings, emotion)
    e = EMOTIONS[emotion]
    spread = float(v['range'])
    items, phrase = [], []

    def close(mark, end):
        if not phrase:
            return
        shape = 'question' if mark in QUESTIONS and end else 'exclaim' if mark in EXCLAMATIONS and end else 'statement'
        wide = 1.3 if shape == 'exclaim' else 1.0
        lift = 0.2 * spread if shape == 'exclaim' else 0.0
        n = len(phrase)
        for j, item in enumerate(phrase):
            fall = spread * 0.3 * (1 - 2 * j / max(n - 1, 1))
            step = spread * 0.4 * wide * (_unit_draw('note', dialect_name, item['_unit'], j) - 0.5)
            item['note'] = fall + step + lift
        last = phrase[-1]
        if shape == 'question' and question != 'level':
            last['note'] += (0.6 if question == 'rise' else -0.45) * spread
            if question == 'rise' and n > 1:              # in a short phrase the declination is as wide as the rise
                last['note'] = max(last['note'], phrase[-2]['note'] + 0.25 * spread)
        elif shape != 'question':
            last['note'] -= 0.45 * spread
        last['length'] *= voice.FINAL_LENGTHENING
        phrase.clear()

    for k, p in enumerate(ps):
        spoken = any('syllable' in i for i in items)       # before the first unit, a mark or a space takes no time: the voice starts at once
        if 'unit' in p:
            length = (1.0 + 0.16 * (_unit_draw('length', dialect_name, p['unit'], k) - 0.5)) * (1 + LONG_FACTOR * p['long'])
            item = {'syllable': syllable_of(p['unit'], dialect_name, syllables), 'length': length, 'note': 0.0, '_unit': p['unit'], '_piece': k}
            items.append(item)
            phrase.append(item)
        elif 'pause' in p:
            close(p['pause'], p['end'])
            items.append({'pause': ',' if not p['end'] else '.', 'length': (END if p['end'] else PAUSE) * e['pause'] if spoken else 0.0, '_piece': k})
        elif p.get('graphemes'):
            items.append({'pause': ' ', 'length': GAP if spoken else 0.0, '_piece': k})
    close('.', True)
    for item in items:
        item.pop('_unit', None)
    return items, (gs, ps), v


def table(text, plan_pieces, items, events, start_s=0.0, rate=voice.RATE, frames=None):
    """When each grapheme of the text (as written) starts and ends, in frames of the final file: a unit's graphemes share its syllable's span in
    order, a pause's or a gap's share its span, and a silent one sits at the end of what it follows. `start_s` is the layer's start in the
    sound; `frames`, the final file's length, ends any span the file's tidy ending cut. Returns {'graphemes': [...], 'syllables': [...]}."""
    gs, ps = plan_pieces
    span = {}
    for item, e in zip(items, events):
        span[item['_piece']] = (e['start'], e['end'])
    cp = [0]
    u16 = [0]
    for g in gs:
        cp.append(cp[-1] + len(g))
        u16.append(u16[-1] + sum(2 if ord(c) > 0xFFFF else 1 for c in g))
    times = [None] * len(gs)
    last_end = 0.0
    for k, p in enumerate(ps):
        a, b = span.get(k, (last_end, last_end))
        members = p.get('graphemes', [])
        for j, i in enumerate(members):
            times[i] = (a + (b - a) * j / len(members), a + (b - a) * (j + 1) / len(members))
        for i in p.get('silent', []):
            times[i] = (b, b)
        last_end = b
    for i, t in enumerate(times):
        if t is None:
            times[i] = (last_end, last_end)
    for i in range(len(times) - 2, -1, -1):              # in the text's order: a silent character shows with what follows it, never after,
        if times[i][0] > times[i + 1][0]:                 # and takes none of its time
            times[i] = (times[i + 1][0], times[i + 1][0])

    def frame(t, start=False):                           # a start lies on a frame the file has, so that it is reached
        f = int(round(start_s * rate)) + int(round(t * rate))    # the layer's start and a time in it each rounded, as synthesis places them
        return f if frames is None else min(f, frames - 1) if start else min(f, frames)
    def span(a, b):                                       # a span of no length stays so, also where it is held inside the file
        first = frame(a, True)
        return first, (max(first, frame(b)) if b > a else first)
    out = [dict(zip(('text', 'cp', 'u16', 'start', 'end'), (g, [cp[i], cp[i + 1]], [u16[i], u16[i + 1]], *span(a, b))))
           for i, (g, (a, b)) in enumerate(zip(gs, times))]
    syl = [dict(zip(('syllable', 'start', 'end'), (item['syllable'], *span(e['start'], e['end'])))) for item, e in zip(items, events)
           if 'syllable' in item]
    return {'graphemes': out, 'syllables': syl}
