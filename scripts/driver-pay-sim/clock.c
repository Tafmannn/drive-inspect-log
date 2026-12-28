/* Test-only: shifts wall-clock time by the offset (seconds) in a shared mmap'd file. Monotonic clocks untouched. */
#define _GNU_SOURCE
#include <time.h>
#include <sys/time.h>
#include <sys/syscall.h>
#include <sys/mman.h>
#include <unistd.h>
#include <fcntl.h>
static volatile long long *off;
static long long shift(void){ if(!off){ int fd=open("/paysim/offset.bin",O_RDONLY); if(fd<0) return 0;
  void*p=mmap(0,8,PROT_READ,MAP_SHARED,fd,0); close(fd); if(p==MAP_FAILED) return 0; off=p; } return *off; }
int clock_gettime(clockid_t c, struct timespec*t){ int r=syscall(SYS_clock_gettime,c,t); if(!r&&(c==CLOCK_REALTIME||c==CLOCK_REALTIME_COARSE)) t->tv_sec+=shift(); return r; }
int gettimeofday(struct timeval*tv, void*tz){ struct timespec t; clock_gettime(CLOCK_REALTIME,&t); if(tv){tv->tv_sec=t.tv_sec; tv->tv_usec=t.tv_nsec/1000;} return 0; }
time_t time(time_t*o){ struct timespec t; clock_gettime(CLOCK_REALTIME,&t); if(o)*o=t.tv_sec; return t.tv_sec; }
