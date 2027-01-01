// SPDX-License-Identifier: GPL-3.0-only
#include "bridge.h"
#include "session.h"
#include <sys/socket.h>
#include <sys/prctl.h>
#include <unistd.h>
#include <signal.h>
#include <errno.h>
#include <sodium.h>
#include <string.h>
using namespace cp103;
namespace {
static int respond(Reply103 reply,const void *bytes=nullptr) {
    iovec parts[]={{&reply,sizeof reply},{const_cast<void *>(bytes),reply.count}};
    msghdr msg{};msg.msg_iov=parts;msg.msg_iovlen=reply.count?2:1;
    return sendmsg(0,&msg,MSG_NOSIGNAL)==ssize_t(sizeof reply+reply.count)?0:-1;
}
static plist_t parse(const char *bytes,size_t length){
    if(!length)return plist_new_dict();
    plist_t p=nullptr;
    if(length<8 || memcmp(bytes,"bplist00",8) || plist_from_bin(bytes,length,&p)
        || !p || plist_get_node_type(p)!=PLIST_DICT){
        plist_free(p);return nullptr;
    }
    return p;
}
static int exchange(Receiver *r,const Request103 &h,const char *body) {
    Reply103 reply{};
    bool direct=!strcmp(h.method,"poll-aac");
    if(direct || !strcmp(h.method,"poll")){
        // A full queue applies TCP backpressure. Keep every control round
        // trip bounded even if the sender fills the negotiated buffer.
        const unsigned budget=intakeBudget(r);
        for(unsigned i=0;i<budget;i++)if(receive(r)!=Ready)break;
        Output out{};
        reply.status=output(r,h.now,&out,direct);
        if(reply.status==Ready){
            reply.count=out.size;reply.generation=out.generation;
            reply.channels=out.channels;reply.timestamp=out.timestamp;reply.due=out.due;
        }
        reply.active=active(r);
        // The generation is only meaningful on a successful audio reply.
        if(reply.status==Invalid && !reply.active){
            reply.generation=retirement(r);
            if((reply.generation&255)==1)reply.timestamp=rejectedSize(r);
        }
        if(reply.status==Wait){
            // No audio body on Wait. Reuse only the otherwise unused
            // metadata, keeping the existing bridge ABI unchanged.
            reply.generation=takeMarkers(r) | (takeSkip(r)<<16);
            reply.channels=waitState(r);
            reply.timestamp=queued(r);
            reply.due=out.due;
        }
        return respond(reply,out.wire);
    }
    auto req=parse(body,h.requestBytes);
    auto result=parse(body+h.requestBytes,h.responseBytes);
    const auto before=generation(r);
    const bool wasActive=active(r);
    reply.status=Rejected;
    if(req && result){
        if(!strcmp(h.method,"/info"))reply.status=info(r,result);
        else if(!strcmp(h.method,"SETUP") && !plist_dict_get_item(req,"streams"))
            reply.status=enable(r,req,result);
        else reply.status=control(r,h.method,req,result,h.now);
    }
    char *binary=nullptr;
    if(reply.status==Handled && (plist_to_bin(result,&binary,&reply.count) ||
            !binary || reply.count>ControlLimit)){
        reply.status=Rejected;reply.count=0;
    }
    reply.active=active(r);
    // Only control replies use this field as a change flag. Determine it
    // where the actual stream state is known, including partial flushes.
    if(reply.status==Handled && (generation(r)!=before || (wasActive && !reply.active)))
        reply.generation=ControlDiscard103;
    int rc=respond(reply,binary);
    plist_mem_free(binary);plist_free(req);plist_free(result);
    return rc;
}
}

int run_worker(){
    if(geteuid()!=65534 || getegid()!=65534 || prctl(PR_SET_PDEATHSIG,SIGTERM) ||
       getppid()==1 || prctl(PR_SET_DUMPABLE,0) || prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0))return 1;
    static struct { Request103 header; char body[ControlLimit]; } packet;
    // Confirm exec and the private protocol revision before advertising.
    if(send(0,"S24v2",5,MSG_NOSIGNAL)!=5)return 1;
    Receiver *r=nullptr;
    for(;;){
        ssize_t n=recv(0,&packet,sizeof packet,MSG_TRUNC);
        if(n<0 && errno==EINTR)continue;
        auto &h=packet.header;
        if(n<ssize_t(sizeof h) || h.requestBytes>ControlLimit ||
           h.responseBytes>ControlLimit-h.requestBytes ||
           n!=ssize_t(sizeof h+h.requestBytes+h.responseBytes) || h.method[31])break;
        if(!r)r=create({h.local,h.peer,h.channels,h.timeline});
        if(!r)break;
        int status=exchange(r,h,packet.body);
        sodium_memzero(&packet,sizeof packet);
        if(status)break;
    }
    destroy(r);return 0;
}
#ifndef CP103_CHECK
int main(){return run_worker();}
#endif
