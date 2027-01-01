// SPDX-License-Identifier: GPL-3.0-only
#define _GNU_SOURCE
#include "bridge.h"
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <errno.h>
#include <grp.h>
#include <string.h>
#include <stdlib.h>
#include <dlfcn.h>
#include <signal.h>

uint64_t bridge_now(ReadClock103 reader,void *clock){
    uint64_t fixed=reader(clock);
    return (fixed>>32)*1000000000ULL+(((uint64_t)(uint32_t)fixed*1000000000ULL)>>32);
}

struct Bridge103 {
    int fd, active;
#ifdef OWNICE_ASYNC_MEDIA
    int discard_music;
#endif
    pid_t child;
    struct Request103 route;
    void *core;
    void *(*encode)(void *,const void *,int,int,void *);
    void *(*decode)(void *,void *,int,void *,void *);
    void *(*create)(void *,const void *,int);
    const void *(*bytes)(void *);
    int (*size)(void *);
    void (*release)(void *);
};

int bridge_disconnected(const struct Bridge103 *b){return !b || b->fd<0;}
int bridge_active(const struct Bridge103 *b){return b && b->fd>=0 && b->active;}
#ifdef OWNICE_ASYNC_MEDIA
int bridge_discard_music(const struct Bridge103 *b){return b->discard_music;}
#endif

void bridge_close(struct Bridge103 *b){
    if(!b)return;
    if(b->fd>=0)close(b->fd);
    if(b->child>0){
        int status;
        for(int i=0;i<20;i++){
            pid_t p=waitpid(b->child,&status,WNOHANG);
            if(p==b->child || (p<0 && errno==ECHILD)){b->child=0;break;}
            usleep(5000);
        }
        if(b->child>0){
            kill(b->child,SIGKILL);
            while(waitpid(b->child,&status,0)<0 && errno==EINTR){}
        }
    }
    if(b->core)dlclose(b->core);
    free(b);
}

struct Bridge103 *bridge_open(const char *worker,struct Endpoint103 local,struct Endpoint103 peer,
                               unsigned channels,uint64_t timeline){
    if(!worker || !route103(&local,&peer) || channels<2)return NULL;
    struct Bridge103 *b=calloc(1,sizeof *b);
    if(!b)return NULL;
    b->fd=-1;
    b->route=(struct Request103){.local=local,.peer=peer,.channels=channels,.timeline=timeline};
    b->core=dlopen("/usr/z-loader/lib/libCoreUtils.so",RTLD_LAZY|RTLD_LOCAL);
    if(!b->core)goto fail;
#define API(field,name) if(!(b->field=dlsym(b->core,name)))goto fail
    API(encode,"CFPropertyListCreateData");
    API(decode,"CFPropertyListCreateWithData");
    API(create,"CFDataCreate");
    API(bytes,"CFDataGetBytePtr");
    API(size,"CFDataGetLength");
    API(release,"CFRelease");
#undef API
    int fds[2];
    if(socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,fds))goto fail;
    b->fd=fds[0];
    long limit=sysconf(_SC_OPEN_MAX);
    if(limit<=0){close(fds[1]);goto fail;}
    b->child=fork();
    if(!b->child){
        if(dup2(fds[1],0)<0)_exit(110);
        for(int i=1;i<limit;i++)close(i);
        if(!geteuid() && (setgroups(0,NULL) || setgid(65534) || setuid(65534)))_exit(111);
        char *const argv[]={(char *)worker,NULL};
        char *const envp[]={NULL};
        execve(worker,argv,envp);
        _exit(112);
    }
    close(fds[1]);
    if(b->child<0)goto fail;
    struct timeval tv={.tv_sec=1};
    if(setsockopt(b->fd,SOL_SOCKET,SO_RCVTIMEO,&tv,sizeof tv) ||
       setsockopt(b->fd,SOL_SOCKET,SO_SNDTIMEO,&tv,sizeof tv))goto fail;
    char ready[5];
    if(recv(b->fd,ready,sizeof ready,MSG_TRUNC)!=sizeof ready ||
       memcmp(ready,"S24v2",5)){errno=EPROTO;goto fail;}
    return b;
fail:
    { int reason=errno; bridge_close(b); errno=reason; return NULL; }
}

static int transact(struct Bridge103 *b,const char *method,uint64_t now,void *req,void *base,
                    struct Reply103 *reply,void *result,unsigned capacity){
    if(!b || b->fd<0 || !method || strlen(method)>=32 || !reply || !result)return -1;
    struct Request103 h=b->route;
    h.now=now;
    strcpy(h.method,method);
    if(req)h.requestBytes=b->size(req);
    if(base)h.responseBytes=b->size(base);
    if(h.requestBytes>ControlLimit || h.responseBytes>ControlLimit-h.requestBytes)return -1;
    struct iovec request[]={{&h,sizeof h},{req?(void*)b->bytes(req):NULL,h.requestBytes},
                            {base?(void*)b->bytes(base):NULL,h.responseBytes}};
    struct msghdr msg={.msg_iov=request,.msg_iovlen=3};
    if(sendmsg(b->fd,&msg,MSG_NOSIGNAL)!=
       (ssize_t)(sizeof h+h.requestBytes+h.responseBytes))goto fail;
    struct iovec response[]={{reply,sizeof *reply},{result,capacity}};
    msg=(struct msghdr){.msg_iov=response,.msg_iovlen=2};
    ssize_t n=recvmsg(b->fd,&msg,MSG_TRUNC);
    if(n<(ssize_t)sizeof *reply || reply->count>capacity ||
       n!=(ssize_t)(sizeof *reply+reply->count))goto fail;
    b->active=reply->active;
    return reply->status;
fail:
    close(b->fd);b->fd=-1;
    return -1;
}

int bridge_control(struct Bridge103 *b,const char *method,const void *request,
                   const void *original,void **response,uint64_t session_ns){
    if(!b || !response || !method || !strcmp(method,"poll") || !strcmp(method,"poll-aac"))return -1;
    *response=NULL;
    void *req=request?b->encode(NULL,request,200,0,NULL):NULL;
    void *base=original?b->encode(NULL,original,200,0,NULL):NULL;
    struct Reply103 reply;
    unsigned char *buf=malloc(ControlLimit);
    int rc=-1;
    if(buf && (!request || req) && (!original || base)){
        rc=transact(b,method,session_ns,req,base,&reply,buf,ControlLimit);
        if(rc==1){
#ifdef OWNICE_ASYNC_MEDIA
            b->discard_music=reply.generation==ControlDiscard103;
#endif
            void *data=b->create(NULL,buf,reply.count);
            if(data){*response=b->decode(NULL,data,0,NULL,NULL);b->release(data);}
            if(!*response)rc=-1;
        }
    }
    free(buf);
    if(req)b->release(req);
    if(base)b->release(base);
    return rc;
}
int bridge_poll(struct Bridge103 *b,int direct,uint64_t now,struct Reply103 *reply,
                uint8_t *pcm,unsigned capacity){
    return transact(b,direct?"poll-aac":"poll",now,NULL,NULL,reply,pcm,capacity);
}

static int matches(const char *span,unsigned len,const char *name){
    return span && len==strlen(name) && !memcmp(span,name,len);
}

int bridge_request(struct Bridge103 *b,const char *method,unsigned method_len,
                   const char *resource,unsigned resource_len,
                   const void *request,const void *original,void **response,uint64_t now){
    if(!b || !method || !response)return -1;
    *response=NULL;
    static const char *const controls[]={
        "SETUP","TEARDOWN","GETANCHOR","SETRATE","SETRATEANCHORTIME",
        "SETMAGICCOOKIE","FLUSHBUFFERED"
    };
    const char *name=NULL;
    int post=matches(method,method_len,"POST");
    if(post || matches(method,method_len,"GET")){
        if(!resource || !resource_len || resource_len>8192)return 0;
        const char *query=memchr(resource,'?',resource_len);
        unsigned path=query?(unsigned)(query-resource):resource_len;
        if(matches(resource,path,"/info"))name="/info";
        else if(post && matches(resource,path,"/feedback"))name="/feedback";
        else if(post && matches(resource,path,"/rateandanchortime"))name="/rateandanchortime";
    }else{
        for(unsigned i=0;i<sizeof controls/sizeof *controls;i++){
            if(matches(method,method_len,controls[i])){name=controls[i];break;}
        }
    }
    if(!name)return 0;
    return bridge_control(b,name,request,original,response,now);
}
