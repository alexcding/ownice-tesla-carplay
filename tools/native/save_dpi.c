#include "display_dpi.h"
extern unsigned fwrite(const void *, unsigned, unsigned, void *);
extern int rename(const char *, const char *);
extern int unlink(const char *);
extern int fflush(void *), fileno(void *), fsync(int);

/* Explicit settings commands only. No writes on view changes or INIT. */
void zq_save_dpi(unsigned word) {
    if ((word & 0xffff00ffu) != 0x5b000000u) return;
    unsigned dpi = (word >> 8) & 255;
    if (dpi != 100 && dpi != 120 && dpi != 140 && dpi != 160) return;
    if (read_dpi() == dpi) return;
    char line[] = "100\n";
    line[1] += (dpi - 100) / 10;
    void *f = fopen(ZQ_DPI_TEMP, "w");
    if (!f) return;
    int ok = fwrite(line, 1, 4, f) == 4 && !fflush(f) && !fsync(fileno(f));
    if (fclose(f) || !ok || rename(ZQ_DPI_TEMP, ZQ_DPI_FILE)) unlink(ZQ_DPI_TEMP);
}
