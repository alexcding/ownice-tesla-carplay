// SPDX-License-Identifier: GPL-3.0-only
#pragma once
#include <netinet/in.h>
#include <string.h>
#include <sys/socket.h>

// The private glibc / musl ARM interface carries a normalized host address,
// including the interface index of a scoped IPv6 address. Never copy a
// control port into the TCP media listener.
struct Endpoint103 {
    uint32_t family, scope;
    uint8_t ip[16];
};
union Socket103 {
    struct sockaddr sa;
    struct sockaddr_in v4;
    struct sockaddr_in6 v6;
};
static inline int endpoint103(struct Endpoint103 *ep,const union Socket103 *s,socklen_t len){
    memset(ep,0,sizeof *ep);
    if(s->sa.sa_family==AF_INET && len==sizeof s->v4){
        ep->family=AF_INET;
        memcpy(ep->ip,&s->v4.sin_addr,4);
    }else if(s->sa.sa_family==AF_INET6 && len==sizeof s->v6){
        const struct in6_addr *ip=&s->v6.sin6_addr;
        if(IN6_IS_ADDR_V4MAPPED(ip)){
            ep->family=AF_INET;
            memcpy(ep->ip,ip->s6_addr+12,4);
        }else{
            if(IN6_IS_ADDR_UNSPECIFIED(ip) || IN6_IS_ADDR_MULTICAST(ip))return 0;
            ep->family=AF_INET6;
            if(IN6_IS_ADDR_LINKLOCAL(ip)){
                if(!s->v6.sin6_scope_id)return 0;
                ep->scope=s->v6.sin6_scope_id;
            }
            memcpy(ep->ip,ip,16);
            return 1;
        }
    }else return 0;
    return ep->ip[0]<224 && (ep->ip[0]|ep->ip[1]|ep->ip[2]|ep->ip[3])!=0;
}
static inline int matches103(const struct Endpoint103 *a,const struct Endpoint103 *b){
    return a->family==b->family && a->scope==b->scope && !memcmp(a->ip,b->ip,16);
}
static inline socklen_t socket103(union Socket103 *s,const struct Endpoint103 *ep){
    memset(s,0,sizeof *s);
    if(ep->family==AF_INET6){
        s->v6.sin6_family=AF_INET6;
        s->v6.sin6_scope_id=ep->scope;
        memcpy(&s->v6.sin6_addr,ep->ip,16);
        return sizeof s->v6;
    }
    if(ep->family!=AF_INET)return 0;
    s->v4.sin_family=AF_INET;
    memcpy(&s->v4.sin_addr,ep->ip,4);
    return sizeof s->v4;
}
static inline int route103(const struct Endpoint103 *local,const struct Endpoint103 *peer){
    union Socket103 s;
    struct Endpoint103 check;
    if(local->family!=peer->family ||
       (local->scope && peer->scope && local->scope!=peer->scope))return 0;
    socklen_t n=socket103(&s,local);
    if(!endpoint103(&check,&s,n) || !matches103(&check,local))return 0;
    n=socket103(&s,peer);
    return endpoint103(&check,&s,n) && matches103(&check,peer);
}
