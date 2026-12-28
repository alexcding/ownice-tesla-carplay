/* CPU cost of sealing synthetic records with OpenSSL EVP. No network or device
 * keys. This is a relative implementation benchmark, not a TLS endpoint. */
#include <openssl/evp.h>
#include <openssl/sha.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/auxv.h>
#ifdef HYBRID
/* Only the upstream ChaCha20 object needs ARM dispatch in this build. */
unsigned int OPENSSL_armcap_P = 1;
#else
extern unsigned int OPENSSL_armcap_P;
#endif
#define SIZE 16384
#define COUNT 64
static unsigned char data[SIZE], result[SIZE+16], check[SIZE+16];
static const unsigned char aad[] = {23,3,3,0x40,0x10};
static int seal(EVP_CIPHER_CTX *ctx, unsigned int seq) {
    unsigned char iv[12] = {0};
    int n, end;
    memcpy(iv+8,&seq,4);
    return EVP_EncryptInit_ex(ctx,NULL,NULL,NULL,iv) &&
        EVP_EncryptUpdate(ctx,NULL,&n,aad,sizeof aad) &&
        EVP_EncryptUpdate(ctx,result,&n,data,SIZE) && n == SIZE &&
        EVP_EncryptFinal_ex(ctx,result+n,&end) && !end &&
        EVP_CIPHER_CTX_ctrl(ctx,EVP_CTRL_AEAD_GET_TAG,16,result+SIZE);
}
static int run(const EVP_CIPHER *cipher, const char *name, int smoke) {
    EVP_CIPHER_CTX *ctx = EVP_CIPHER_CTX_new();
    unsigned char key[32], iv[12]={0}, digest[32];
    for(unsigned i=0;i<sizeof key;i++) key[i]=(unsigned char)(i+1);
    if (!ctx || !EVP_EncryptInit_ex(ctx,cipher,NULL,key,iv) || !seal(ctx,0)) return 0;
    SHA256(result,sizeof result,digest);
    printf("%s sha256=",name);
    for(unsigned i=0;i<sizeof digest;++i) printf("%02x",digest[i]);
    int n,end;
    if(!EVP_DecryptInit_ex(ctx,cipher,NULL,key,iv) ||
       !EVP_DecryptUpdate(ctx,NULL,&n,aad,sizeof aad) ||
       !EVP_DecryptUpdate(ctx,check,&n,result,SIZE) || n!=SIZE ||
       !EVP_CIPHER_CTX_ctrl(ctx,EVP_CTRL_AEAD_SET_TAG,16,result+SIZE) ||
       !EVP_DecryptFinal_ex(ctx,check+n,&end) || end || memcmp(data,check,SIZE)) return 0;
    if(!EVP_EncryptInit_ex(ctx,cipher,NULL,key,iv)) return 0;
    for(unsigned j=1;j<=4;++j) if(!seal(ctx,j)) return 0;
    for(unsigned rep=0;!smoke && rep<5;rep++) {
        struct timespec start,stop;
        if(clock_gettime(CLOCK_PROCESS_CPUTIME_ID,&start)) return 0;
        for(unsigned j=0;j<COUNT;j++) if(!seal(ctx,5+rep*COUNT+j)) return 0;
        if(clock_gettime(CLOCK_PROCESS_CPUTIME_ID,&stop)) return 0;
        long long ns=(stop.tv_sec-start.tv_sec)*1000000000LL+stop.tv_nsec-start.tv_nsec;
        if(ns<=0) return 0;
        printf(" %lld",ns);
    }
    putchar('\n');
    EVP_CIPHER_CTX_free(ctx);
    return 1;
}
int main(int argc,char **argv) {
    int smoke=argc==2 && !strcmp(argv[1],"--smoke");
    if(!smoke && argc!=1) return 1;
    alarm(15);
    if (!(getauxval(AT_HWCAP)&(1u<<12)) || !(OPENSSL_armcap_P&1)) return 2;
    for (unsigned i=0;i<SIZE;i++) data[i]=(unsigned char)(i*13+9);
    return !(run(EVP_chacha20_poly1305(),"chacha20-poly1305",smoke) &&
             run(EVP_aes_128_gcm(),"aes-128-gcm",smoke) &&
             run(EVP_aes_256_gcm(),"aes-256-gcm",smoke));
}
