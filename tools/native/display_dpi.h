/* The adapter owns the setting. Only four exact, newline-terminated values
 * are valid. The file is also the browser's read-only confirmation. */
#define ZQ_DPI_FILE "/usr/z-loader/zjinnova/web/zq-dpi.txt"
#define ZQ_DPI_TEMP ZQ_DPI_FILE ".tmp"
extern void *fopen(const char *, const char *);
extern int fclose(void *);
extern unsigned fread(void *, unsigned, unsigned, void *);

static unsigned read_dpi(void) {
    char buf[5];
    void *f = fopen(ZQ_DPI_FILE, "r");
    if (!f) return 0;
    unsigned n = fread(buf, 1, sizeof(buf), f);
    if (fclose(f) || n != 4 || buf[0] != '1' || buf[2] != '0' || buf[3] != '\n') return 0;
    if (buf[1] != '0' && buf[1] != '2' && buf[1] != '4' && buf[1] != '6') return 0;
    return 100 + (buf[1] - '0') * 10;
}
