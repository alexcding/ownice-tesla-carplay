// SPDX-License-Identifier: GPL-3.0-only
// Retain the paired library ABI, returning every request to the installed
// vendor handler. No feature offer, custom worker, codec or output hook.
__attribute__((visibility("default")))
int ownice_carplay_audio103(unsigned operation,void *connection,void *args,void *serializer){
    (void)operation;
    (void)connection;
    (void)args;
    (void)serializer;
    return 0;
}
