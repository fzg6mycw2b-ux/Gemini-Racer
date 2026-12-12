"""Creature calls: idle, alert, attack, hurt and death, each a short shape of syllables in a project's voice, its pitch contour, roughness,
breath and loudness this skill's choices in the directions Morton (1977) found across birds and mammals, as Ohala (1996) restates them: a
hostile animal's call low, harsh and rough, a fearful or appeasing one's high and tonal.

A call is items for voice.lay_out (a contour within one vowel is that vowel said again at the next note, which the engine joins without a
step), the voice moved for the call (its pitch by semitones, its pace, breath and roughness, kept within the voice's limits) and the sound's
default trim_db (the level step would undo a loudness in the signal; the trim it keeps)."""
from . import voice

# syllables as (syllable, length in syllables of the voice's rate, note in semitones, level of its voicing 0-1)
CALLS = {
    'idle': {'items': (('mu', 1.0, 0.0, 1.0), ('mu', 1.4, -1.0, 0.8)), 'pitch': 0.0, 'rate': 0.8, 'breath': 0.1, 'rough': 0.0,
             'trim_db': -4.0},                                                       # a soft murmur, tonal
    'alert': {'items': (('wa', 0.5, 2.0, 1.0), ('a', 0.4, 6.0, 1.0), ('a', 0.5, 1.0, 0.9)), 'pitch': 2.0, 'rate': 1.0, 'breath': 0.0,
              'rough': 0.2, 'trim_db': -1.0},                                        # a short call that rises and falls
    'attack': {'items': (('ga', 0.8, 0.0, 1.0), ('a', 1.0, -1.0, 1.0), ('a', 1.0, -3.0, 0.9)), 'pitch': -7.0, 'rate': 0.9, 'breath': 0.2,
               'rough': 0.9, 'trim_db': 2.0},                                        # hostile: low, harsh, a subharmonic
    'hurt': {'items': (('a', 0.4, 9.0, 1.0), ('a', 0.5, 6.0, 1.0), ('a', 0.8, 0.0, 0.8)), 'pitch': 5.0, 'rate': 1.0, 'breath': 0.1,
             'rough': 0.35, 'trim_db': 0.0},                                         # a high cry that falls
    'death': {'items': (('o', 1.0, 2.0, 1.0), ('o', 1.2, 0.0, 0.8), ('u', 1.4, -4.0, 0.55), ('u', 1.8, -9.0, 0.3)), 'pitch': 0.0, 'rate': 0.7,
              'breath': 0.3, 'rough': 0.4, 'trim_db': -1.0},                         # a long fall that fades
}
NAMES = tuple(CALLS)


def plan(call, settings):
    """(items for voice.lay_out, the voice moved for the call)."""
    shape = CALLS[call]
    moved = dict(settings)
    for key, value in (('pitch', settings['pitch'] * 2 ** (shape['pitch'] / 12)), ('rate', settings['rate'] * shape['rate']),
                       ('breath', settings['breath'] + shape['breath']), ('rough', max(settings['rough'], shape['rough']))):
        lo, hi = voice.LIMITS[key]
        moved[key] = min(max(float(value), lo), hi)
    items = [{'syllable': s, 'length': length, 'note': note, 'level': level} for s, length, note, level in shape['items']]
    return items, moved


def duration(call, settings, time=1.0):
    """The seconds a call lasts: its syllables and the voice's release."""
    items, moved = plan(call, settings)
    return voice.lay_out(items, moved, time)[1] + voice.RELEASE_S * float(time)


def render(source, settings, seed, n=None):
    """A call layer's samples (mono, peak 1): `source` holds 'call', and from a variant maybe 'cents' and 'time'."""
    items, moved = plan(source['call'], settings)
    return voice.render({'items': items, 'cents': source.get('cents', 0.0), 'time': source.get('time', 1.0)}, moved, seed, n)
