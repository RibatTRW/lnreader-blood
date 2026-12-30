#include <stdint.h>
#include <time.h>

/*
 * How LNReader's engine Hermes moves a time to the phone's zone: by today's standard offset, whatever the
 * year, and by an hour more when that time is in summer time. Blood's own clock does not say which are.
 */

/* Seconds east of UTC. */
int64_t words_standard_offset(void) {
    tzset();
    time_t now = time(NULL);
    struct tm tm;
    return localtime_r(&now, &tm) ? tm.tm_gmtoff - (tm.tm_isdst ? 3600 : 0) : 0;
}

/* 3600 in summer time, otherwise 0. `at` is in seconds since 1970. */
int64_t words_summer_offset(int64_t at) {
    time_t then = at;
    struct tm tm;
    return localtime_r(&then, &tm) && tm.tm_isdst ? 3600 : 0;
}
