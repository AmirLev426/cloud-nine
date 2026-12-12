"""Cloud Nine patch for Downtify's YouTube Music matcher (downtify.providers).

Two fixes, each with an on/off switch (environment, see compose.yaml; both on by default):

DOWNTIFY_PREFER_EXPLICIT  YouTube Music often has the clean and the explicit cut of a song with the
                          same title, artist, album and length, so Downtify takes whichever ranks
                          first: often the clean cut, or the music video (usually censored too).
                          This swaps the pick for the explicit twin when one exists.
DOWNTIFY_STRICT_MATCH     Never take a live, remix, acoustic, cover, sped-up... version (in the
                          title or the album name) unless the song itself is one, nor anything
                          whose length is far off the song's. Downtify's own filter misses "live"
                          and album names, and one fallback skips it entirely.

Loaded through PYTHONPATH: Python imports sitecustomize at start-up, and this wraps providers once
Downtify imports it. It uses function names only, so it survives Downtify updates that keep them;
if they change, Downtify starts unpatched and prints "Cloud Nine match patch not applied".
"""

import importlib.abc
import importlib.machinery
import os
import re
import sys


def _flag(name):
    return os.getenv(name, '1').strip().lower() not in {'0', 'false', 'no', 'off'}


EXPLICIT = _flag('DOWNTIFY_PREFER_EXPLICIT')
STRICT = _flag('DOWNTIFY_STRICT_MATCH')
TARGET = 'downtify.providers'

# Words that mark another recording than the studio one. Skipped when the song's own title/album has them.
_VERSION_WORDS = re.compile(
    r'\b(live|en vivo|ao vivo|en directo|in concert|concert|unplugged|acoustic|session|rehearsal|demo'
    r'|remix|rmx|mashup|bootleg|cover|tribute|karaoke|instrumental|acapella|a cappella|sped up'
    r'|slowed|reverb|nightcore|8d|bass boosted|clean|radio edit|edited|reaction|lyrics? video)\b',
    re.IGNORECASE,
)
_ALBUM_WORDS = re.compile(
    r'\b(live|en vivo|ao vivo|in concert|unplugged|remixes|karaoke|tribute|instrumentals?|covers?'
    r'|sped up|slowed|clean)\b',
    re.IGNORECASE,
)


def _patch(p):
    find_ytm = p._find_youtube_music_match
    pick_best = p._pick_best
    log = p.logger

    def seconds(row):
        return (row or {}).get('duration_seconds') or p._parse_duration((row or {}).get('duration'))

    def wrong_version(row, title, album, duration):
        """Why *row* is another recording than the song (title, album, length), or ''."""
        words = set(m.lower() for m in _VERSION_WORDS.findall(f'{title} {album}'))
        extra = [w for w in _VERSION_WORDS.findall(row.get('title') or '') if w.lower() not in words]
        if extra:
            return f'title says {extra[0]!r}'
        alb = row.get('album')
        alb = (alb.get('name') if isinstance(alb, dict) else '') or ''
        extra = [w for w in _ALBUM_WORDS.findall(alb) if w.lower() not in words]
        if extra:
            return f'album {alb!r}'
        have = seconds(row)
        if duration and have and abs(have - duration) > max(15, duration * 0.1):
            return f'{have}s long, song is {duration}s'
        return ''

    def strict_pick_best(results, target_duration, target_title='', target_artists=None, target_album=''):
        if STRICT:
            results = [r for r in results if isinstance(r, dict)
                       and not wrong_version(r, target_title, target_album, target_duration)]
        return pick_best(results, target_duration, target_title, target_artists, target_album)

    def songs_shelf(song):
        """The songs shelf for both word orders, de-duplicated (YouTube Music ranks by word order)."""
        artists_q = ' '.join(song.get('artists') or [])
        title = song.get('name') or ''
        seen, rows = set(), []
        for q in dict.fromkeys(x.strip() for x in (f'{artists_q} {title}', f'{title} {artists_q}')):
            if not q:
                continue
            try:
                found = p._ytm().search(q, filter='songs', limit=10)
            except Exception:
                log.opt(exception=True).debug('match patch: search failed for {!r}', q)
                continue
            for r in found or []:
                if isinstance(r, dict) and r.get('videoId') and r['videoId'] not in seen:
                    seen.add(r['videoId'])
                    rows.append(r)
        return rows

    def find_youtube_music_match(song):
        video_id, result = find_ytm(song)
        title, album = song.get('name') or '', song.get('album_name') or ''
        duration = song.get('duration') or 0
        if STRICT and result and (why := wrong_version(result, title, album, duration)):
            log.info('match patch: dropped videoId={} {!r} for {!r}: {}',
                     video_id, result.get('title'), title, why)
            video_id, result = None, None
        if (result or {}).get('isExplicit') or not (EXPLICIT or (STRICT and not video_id)):
            return video_id, result

        rows = songs_shelf(song)
        args = (duration, title, song.get('artists') or [], album)
        better = None
        if EXPLICIT:
            better = strict_pick_best([r for r in rows if r.get('isExplicit')], *args)
            if better and not duration and seconds(result) and seconds(better) \
                    and abs(seconds(better) - seconds(result)) > 15:
                better = None  # no length to check against: stay near the first pick
        if better is None and not video_id:
            better = strict_pick_best(rows, *args)  # strict mode dropped the pick: find a clean studio one
        if better is None:
            return video_id, result
        if better['videoId'] != video_id:
            log.info('match patch: {!r} -> videoId={} {!r} explicit={} (was {})', title,
                     better['videoId'], better.get('title'), bool(better.get('isExplicit')), video_id or 'none')
        return better['videoId'], better

    p._pick_best = strict_pick_best
    p._find_youtube_music_match = find_youtube_music_match


class _Finder(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path, target=None):
        if name != TARGET:
            return None
        spec = importlib.machinery.PathFinder.find_spec(name, path)
        if spec is None or spec.loader is None:
            return spec
        run = spec.loader.exec_module

        def exec_module(module):
            run(module)
            try:
                _patch(module)
            except Exception as e:  # never stop Downtify from starting
                print(f'Cloud Nine match patch not applied: {e!r}', file=sys.stderr)

        spec.loader.exec_module = exec_module
        return spec


if EXPLICIT or STRICT:
    sys.meta_path.insert(0, _Finder())
