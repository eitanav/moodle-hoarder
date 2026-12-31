import os
import tempfile


def snapshot_download(repo_id, local_files_only=False, tqdm_class=None, **_):
    path = os.path.join(tempfile.gettempdir(), "mh-fake-model", repo_id.replace("/", "--"))
    os.makedirs(path, exist_ok=True)
    for name in ("model.bin", "config.json", "tokenizer.json"):
        open(os.path.join(path, name), "a").close()
    return path
