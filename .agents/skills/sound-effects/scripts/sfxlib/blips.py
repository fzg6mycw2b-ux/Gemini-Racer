"""Blips: a line of text sounded as one short tone per character a reader sees, at the voice's pitch, timed as the text would appear in a
dialogue box, with the same timing table as babble's.

Which characters sound follows babble's rule (babble.pieces with `each`): every letter, wide character and digit is one tone; a small kana
joins the tone before it and a long-vowel mark lengthens it; a space, and a joiner inside a word, are a silent beat; punctuation is a silent
pause, longer at the end of a sentence; anything else (emoji, symbols) is silent and takes no time. A letter's beat (a digit's and a space's
too) is 1 / (rate x 2.5) of a second, babble's two and a half letters to a syllable, and a character babble says as one syllable (a wide
character, or a small kana with nothing before it) takes a syllable's beat, 1 / rate, a long mark adding 0.8 of it as in babble: so over
a line of words a voice's blips and its babble take about as long, in any script (a run of digits is quicker in blips, a letter's beat a
digit, than in babble, a syllable a digit).

Each tone is the voice's pitch (moved by the emotion) and a step within a quarter of its range either way, drawn by SHA-256 of the character,
so that a letter always sounds the same; a band-limited wave (osc.py), rising in 2 ms and falling over the last 40 % of 60 % of its beat, at
most 120 ms. The tones, their lengths and their envelopes are this skill's choice, after what games do (practice, not a rule): a short tone a
character, spaces and punctuation silent, a small variation in pitch."""
import hashlib

import numpy as np

from . import babble, osc

RATE = 48000
TONE_SHARE = 0.6                   # of its beat a tone sounds
TONE_MAX_S = 0.12
ATTACK_S = 0.002
RELEASE_SHARE = 0.4                # of the tone, a raised-cosine fall
TAIL_S = 0.02                      # after the last tone
WAVES = osc.WAVES


def _draw(*parts):
    digest = hashlib.sha256('\x1f'.join(str(p) for p in parts).encode('utf-8')).digest()
    return int.from_bytes(digest[:8], 'big') / 2 ** 64


def sounding(text):
    """Whether the line has a character to sound."""
    return any('unit' in p for p in babble.pieces(text, each=True)[1])


def plan(text, settings, emotion='neutral'):
    """(items, (graphemes, pieces), the voice as the emotion moves it): a tone {'syllable': the text it sounds, 'length' in beats, 'note'},
    a gap or a pause {'pause', 'length' in beats}; each with the index of its piece ('_piece')."""
    gs, ps = babble.pieces(text, each=True)
    if not any('unit' in p for p in ps):
        raise babble.BabbleError('the line has nothing to sound: it holds no letter, character or digit (only punctuation, spaces or symbols)')
    v = babble.with_emotion(settings, emotion)
    e = babble.EMOTIONS[emotion]
    spread = float(v['range'])
    items = []
    for k, p in enumerate(ps):
        spoken = any('syllable' in i for i in items)       # before the first character, a mark or a space takes no time (as in babble)
        if 'unit' in p:
            note = spread * 0.5 * (_draw('blip', p['unit']) - 0.5)
            syllabic = babble.kind(gs[p['graphemes'][0]]) in ('wide', 'small')     # a character babble says as one syllable
            beats = babble.LETTERS_PER_UNIT if syllabic else 1.0                    # takes a syllable's beat, a letter or a digit a letter's
            items.append({'syllable': p['unit'], 'length': beats * (1.0 + babble.LONG_FACTOR * p['long']), 'note': note, '_piece': k})
        elif 'pause' in p:
            length = (babble.END if p['end'] else babble.PAUSE) * babble.LETTERS_PER_UNIT * e['pause'] if spoken else 0.0
            items.append({'pause': '.' if p['end'] else ',', 'length': length, '_piece': k})
        elif p.get('graphemes'):
            items.append({'pause': ' ', 'length': 1.0 if spoken else 0.0, '_piece': k})
    return items, (gs, ps), v


def lay_out(items, voice, time=1.0):
    """Items laid out in seconds: [{'syllable' or 'pause', 'start', 'end', 'note'}] and the line's length (the tail after it not counted)."""
    beat = 1.0 / (float(voice['rate']) * babble.LETTERS_PER_UNIT) * float(time)
    events, t = [], 0.0
    for item in items:
        length = float(item['length']) * beat
        event = {'start': t, 'end': t + length}
        if 'syllable' in item:
            event.update(syllable=item['syllable'], note=float(item['note']))
        else:
            event['pause'] = item['pause']
        events.append(event)
        t += length
    return events, t


def tone_seconds(event):
    """How long a tone sounds: 60 % of its beat, at most TONE_MAX_S (also in a stretched variant)."""
    return min(TONE_SHARE * (event['end'] - event['start']), TONE_MAX_S)


def duration(text, settings, emotion='neutral', time=1.0):
    """The seconds a blips layer of this text lasts: its tones and their pauses, and a short tail."""
    items, _, moved = plan(text, settings, emotion)
    return lay_out(items, moved, time)[1] + TAIL_S * float(time)


def render(source, voice, n=None):
    """A blips layer's samples (mono, peak 1): `source` holds 'text', maybe 'emotion', 'wave' (one of osc.WAVES; square unless given), and from
    a variant 'cents' and 'time'. The whole line is made, then cut or padded with silence to n."""
    time = float(source.get('time', 1.0))
    items, _, moved = plan(source['text'], voice, source.get('emotion', 'neutral'))
    events, end = lay_out(items, moved, time)
    total = int(round((end + TAIL_S * time) * RATE))
    out = np.zeros(max(total, 1))
    pitch = float(moved['pitch']) * 2 ** (float(source.get('cents', 0.0)) / 1200)
    wave = source.get('wave', 'square')
    for e in events:
        if 'syllable' not in e:
            continue
        a = int(round(e['start'] * RATE))
        m = max(int(round(tone_seconds(e) * RATE)), 8)
        freq = np.full(m, pitch * 2 ** (e['note'] / 12))
        tone = osc.wave(wave, freq, duty=0.25 if wave == 'pulse' else 0.5)
        env = np.ones(m)
        rise = min(max(int(ATTACK_S * RATE), 1), m // 2)
        env[:rise] = np.linspace(0.0, 1.0, rise, endpoint=False)
        fall = max(int(RELEASE_SHARE * m), 1)
        env[m - fall:] = 0.5 * (1 + np.cos(np.pi * (np.arange(fall) + 1) / fall))
        b = min(a + m, len(out))
        out[a:b] += (tone * env)[:b - a]
    peak = float(np.max(np.abs(out)))
    out = out / peak if peak > 0 else out
    if n is not None:
        n = int(n)
        out = out[:n] if n <= len(out) else np.concatenate([out, np.zeros(n - len(out))])
    return out


def timing_table(source, voice, start_s=0.0, frames=None):
    """The timing table of a blips layer (babble.table), its tones under 'syllables' with the text each sounds; a tone and its character
    span the tone, not its beat."""
    items, pieces, moved = plan(source['text'], voice, source.get('emotion', 'neutral'))
    events, _ = lay_out(items, moved, float(source.get('time', 1.0)))
    events = [dict(e, end=(int(round(e['start'] * RATE)) + max(int(round(tone_seconds(e) * RATE)), 8)) / RATE) if 'syllable' in e else e
              for e in events]                          # a tone ends where synthesis ends it: its start and its length each in whole frames
    return babble.table(source['text'], pieces, items, events, start_s=start_s, frames=frames)
