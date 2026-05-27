#!/usr/bin/env python3
"""
tts_mac.py

Simple macOS text-to-speech helper using the system `say` command.

Functions:
  text_to_speech(text, output_aiff=None, output_mp3=None, voice='Zarvox', mp3_bitrate='192k')

The function uses subprocess to call `say` and optionally `ffmpeg` to convert AIFF -> MP3.
"""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import tempfile
import logging
from typing import Optional, Dict

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


class TTSException(Exception):
    pass


def _which_or_none(cmd: str) -> Optional[str]:
    return shutil.which(cmd)


def text_to_speech(
    text: str,
    output_aiff: Optional[str] = None,
    output_mp3: Optional[str] = None,
    voice: str = 'Shelley',
    mp3_bitrate: str = '192k',
    overwrite: bool = False,
) -> Dict[str, Optional[str]]:
    """
    Synthesize `text` to an AIFF file using macOS `say` and optionally convert to MP3.

    Returns a dict with keys: 'aiff' -> path to AIFF (always present), 'mp3' -> path or None.

    Raises TTSException on fatal errors.
    """

    if not isinstance(text, str) or not text.strip():
        raise TTSException('text must be a non-empty string')

    if platform.system() != 'Darwin':
        raise TTSException('text_to_speech is supported only on macOS (Darwin)')

    say_path = _which_or_none('say')
    if not say_path:
        raise TTSException('`say` command not found on PATH')

    # Prepare output AIFF path
    if output_aiff:
        aiff_path = os.path.abspath(output_aiff)
    else:
        fd, tmp = tempfile.mkstemp(suffix='.aiff')
        os.close(fd)
        aiff_path = tmp

    if os.path.exists(aiff_path) and not overwrite:
        raise TTSException(f'Output AIFF file already exists: {aiff_path} (use overwrite=True)')

    # `say -v Voice -o file.aiff --text` (text provided as last arg)
    cmd = [say_path, '-v', voice, '-o', aiff_path, text]
    logger.info('Running say: %s', ' '.join(cmd))
    try:
        # Use check=True to raise CalledProcessError on failure
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except subprocess.CalledProcessError as e:
        stderr = e.stderr.decode(errors='ignore') if e.stderr else ''
        raise TTSException(f'`say` failed: {stderr}')
    except Exception as e:
        raise TTSException(f'Failed to run `say`: {e}')

    result = {'aiff': aiff_path, 'mp3': None}

    # Optionally convert to MP3 using ffmpeg if requested
    if output_mp3:
        ffmpeg = _which_or_none('ffmpeg')
        if not ffmpeg:
            logger.warning('ffmpeg not found in PATH; skipping MP3 conversion')
        else:
            mp3_path = os.path.abspath(output_mp3)
            if os.path.exists(mp3_path) and not overwrite:
                raise TTSException(f'Output MP3 file already exists: {mp3_path} (use overwrite=True)')
            ff_cmd = [
                ffmpeg,
                '-y' if overwrite else '-n',
                '-i', aiff_path,
                '-codec:a', 'libmp3lame',
                '-b:a', mp3_bitrate,
                mp3_path,
            ]
            logger.info('Running ffmpeg: %s', ' '.join(ff_cmd))
            try:
                subprocess.run(ff_cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                result['mp3'] = mp3_path
            except subprocess.CalledProcessError as e:
                stderr = e.stderr.decode(errors='ignore') if e.stderr else ''
                logger.error('ffmpeg failed: %s', stderr)
                raise TTSException(f'ffmpeg failed: {stderr}')
            except Exception as e:
                raise TTSException(f'Failed to run ffmpeg: {e}')

    return result


if __name__ == '__main__':
    import argparse

    parser = argparse.ArgumentParser(description='macOS text-to-speech helper (say -> AIFF, optional MP3)')
    parser.add_argument('text', nargs='?', default='Hello from Machine Gap — this is a TTS test.', help='Text to speak')
    parser.add_argument('--aiff', '-a', help='Output AIFF file path (default: temp file)')
    parser.add_argument('--mp3', '-m', help='Optional output MP3 file path')
    parser.add_argument('--voice', '-v', default='Shelley', help='Voice name to use (default: Shelley)')
    parser.add_argument('--bitrate', default='192k', help='MP3 bitrate (default: 192k)')
    parser.add_argument('--overwrite', action='store_true', help='Overwrite output files if they exist')
    args = parser.parse_args()

    try:
        out = text_to_speech(args.text, output_aiff=args.aiff, output_mp3=args.mp3, voice=args.voice, mp3_bitrate=args.bitrate, overwrite=args.overwrite)
        logger.info('Synthesis complete: %s', out)
        print('AIFF:', out.get('aiff'))
        if out.get('mp3'):
            print('MP3 :', out.get('mp3'))
    except TTSException as e:
        logger.error('TTS failed: %s', e)
        print('Error:', e)