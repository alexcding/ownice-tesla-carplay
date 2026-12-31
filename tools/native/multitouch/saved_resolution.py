"""Refresh the embedded preferences panel after saving a deferred profile."""
from sync_views import package, once, run, sha, Path, SETTINGS_JS, PAGE, CAST


def update(old,new):
    s=old[SETTINGS_JS].decode()
    s=once(s,'        window.__zq.note("Resolution saved");\n        panel.classList.remove("open");',
             '        window.__zq.note("Resolution saved");\n        render();')
    s=once(s,'      if (liveResize) apply.textContent', '''      if (unchanged && savedRes !== draft.res) apply.textContent = "Cancel saved change";
      if (liveResize) apply.textContent''')
    s=once(s,'            savedRes = draft.res;\n          }',
             '            savedRes = draft.res;\n            render();\n            return;\n          }')
    new[SETTINGS_JS]=s.encode()
    run(['node','--check'],input=new[SETTINGS_JS],check=True)
    for path,parent in ((SETTINGS_JS,PAGE),(PAGE,CAST)):
        prefix=Path(path).name.encode()+b'?v=' if parent==PAGE else b'"audioBuild","'
        new[parent]=once(new[parent],prefix+sha(old[path])[:12].encode(),prefix+sha(new[path])[:12].encode())


if __name__=='__main__':
    package('saved-resolution','session-health.zip',
            '0fe2ed6f45b14012f71adac560b7cb148db51b9cdaa26f1470eed1b7ce5875e7',
            b'2.9.11-oc28+0a871207af02',update)
