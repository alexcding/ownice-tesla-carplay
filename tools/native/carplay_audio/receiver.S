// SPDX-License-Identifier: GPL-3.0-only
// Thumb-2 sites in the hash-pinned paired 2.9.11 library. No transport or
// pairing callbacks change. Every unhandled request resumes the host.
.syntax unified
.thumb
.text
.balign 4
.thumb_func
invoke:
    ldr r3, 1f
0:  add r3, pc
    ldr.w r12, [r3]
    ldr r3, 3f
2:  add r3, pc
    bx r12
.balign 4
1:  .word audio_import - (0b + 4)
3:  .word serializer - (2b + 4)

.macro reply name,op,context,after
.global \name
.thumb_func
\name:
    push {r0-r3,r12,lr}
.if \op == 1
    ldr r2, [sp,#52] // original SP+0x1c, the host's parsed SETUP
    str r2, [sp,#16]
.endif
    movs r0,#\op
    mov r1,\context
    mov r2,sp
    bl invoke
    cmp r0,#0
    bne 1f
    pop {r0-r3,r12,lr}
    bl serialize_call
    b.w \after
1:  add sp,#24
    b.w \after
.endm
reply setup103,1,r4,setup_next
reply info103,2,r5,info_next
reply feedback103,3,r4,feedback_next

.global controls103
.thumb_func
controls103:
    push {r0-r3,r12,lr}
    sub sp,#24
    ldr r0,[sp,#80] // original SP+0x20 response
    str r0,[sp]
    str r5,[sp,#4]
    movs r0,#0
    str r0,[sp,#8]
    str r0,[sp,#12]
    str r0,[sp,#16]
    movs r0,#4
    mov r1,r4
    mov r2,sp
    bl invoke
    add sp,#24
    cmp r0,#0
    bne 1f
    pop {r0-r3,r12,lr}
    blx compare_options
    b.w control_next
1:  add sp,#24
    b.w send_status

.macro release name,after
.global \name
.thumb_func
\name:
    push {r0-r3,r12,lr}
    mov r1,r0
    movs r0,#5
    movs r2,#0
    bl invoke
    pop {r0-r3,r12,lr}
    blx clock_finalize
    b.w \after
.endm
release end103,end_next
release free103,free_next
