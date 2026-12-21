"""Regenerable, bounded image derivatives; never write into the original store."""
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
import os
import time
import warnings
from PIL import Image, ImageOps

_LOCKS = [Lock() for _ in range(32)]
_PRUNE_LOCK = Lock()
_LAST_PRUNE: dict[str, float] = {}
MAX_BYTES = 512 * 1024 * 1024
MAX_FILES = 4000


def preview_key(path, owner, photo_id, digest, edge):
    stat = path.stat()
    return sha256(f'v1|{path.resolve()}|{owner}|{photo_id}|{digest}|{stat.st_mtime_ns}|{stat.st_size}|{edge}'.encode()).hexdigest()


def _prune(directory):
    # Amortize directory scans, and never let cache housekeeping break an image request.
    if not _PRUNE_LOCK.acquire(blocking=False):return
    try:
        now=time.monotonic();key=str(directory)
        if now-_LAST_PRUNE.get(key,float('-inf'))<60:return
        _LAST_PRUNE[key]=now
        files=[]
        for path in directory.glob('*.webp'):
            if not path.is_symlink():
                stat=path.stat();files.append((stat.st_mtime_ns,stat.st_size,path))
        size=sum(item[1] for item in files);count=len(files)
        for _,length,path in sorted(files):
            if size<=MAX_BYTES and count<=MAX_FILES:break
            path.unlink(missing_ok=True);size-=length;count-=1
    except OSError:pass
    finally:_PRUNE_LOCK.release()


def render_preview(path, edge):
    with warnings.catch_warnings():
        warnings.simplefilter('error',Image.DecompressionBombWarning)
        with Image.open(path) as original:
            # JPEG supports reduced-resolution decoding before orientation/resizing.
            original.draft('RGB',(edge,edge))
            image=ImageOps.exif_transpose(original)
            image.thumbnail((edge,edge))
            if image.mode not in ('RGB','RGBA'):image=image.convert('RGBA' if 'transparency' in image.info else 'RGB')
            from io import BytesIO
            out=BytesIO();image.save(out,format='WEBP',quality=85,icc_profile=image.info.get('icc_profile'))
            return out.getvalue()


def cached_preview(directory, key, path, edge):
    """Return derivative bytes; lack of cache disk space never breaks the original."""
    directory=Path(directory);target=directory/(key+'.webp')
    with _LOCKS[int(key[:8],16)%len(_LOCKS)]:
        try:
            if not target.is_symlink() and target.is_file():return target.read_bytes()
        except OSError:pass
        raw=render_preview(path,edge)
        temporary=None
        try:
            directory.mkdir(parents=True,exist_ok=True)
            if directory.is_symlink():return raw
            with NamedTemporaryFile(dir=directory,prefix='.preview-',delete=False) as out:
                temporary=Path(out.name);out.write(raw)
            os.replace(temporary,target);temporary=None
            _prune(directory)
        except OSError:pass
        finally:
            if temporary:
                try:temporary.unlink(missing_ok=True)
                except OSError:pass
        return raw
