package main

import (
	"log"
	"os"
	"syscall"
)

func init() {
	if os.Getenv("OWNICE_CAST_TRIAL") == "1" && os.Geteuid() == 0 {
		if syscall.Setgroups(nil) != nil || syscall.Setgid(65534) != nil || syscall.Setuid(65534) != nil || os.Geteuid() != 65534 {
			log.Fatal("cannot drop privileges")
		}
	}
}
