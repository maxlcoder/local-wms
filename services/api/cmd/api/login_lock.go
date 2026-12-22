package main

import (
 "context"
 "time"

 "github.com/redis/go-redis/v9"
)

const loginFailureLimit = 5
const loginLockDuration = 30 * time.Minute

// Return the remaining lock in milliseconds, if any. A locked key is never
// reset or extended by another attempt.
var updateLoginLock = redis.NewScript(`
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
local limit = tonumber(ARGV[1])
if count >= limit then
 return math.max(1, redis.call('PTTL', KEYS[1]))
end
if ARGV[3] == 'success' then
 redis.call('DEL', KEYS[1])
elseif ARGV[3] == 'failure' then
 count = redis.call('INCR', KEYS[1])
 if count == 1 or count == limit then
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
 end
 if count == limit then
  return tonumber(ARGV[2])
 end
end
return 0
`)

func loginLock(ctx context.Context, cache *redis.Client, account, action string) (time.Duration,error) {
 remaining,err:=updateLoginLock.Run(ctx,cache,[]string{"login:failures:"+account},loginFailureLimit,loginLockDuration.Milliseconds(),action).Int64()
 return time.Duration(remaining)*time.Millisecond,err
}
