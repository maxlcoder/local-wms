package main

import (
 "context"
 "encoding/json"
 "errors"
 "log"
 "net/http"
 "os"
 "strings"
 "strconv"
 "time"

 "github.com/gin-gonic/gin"
 "github.com/jackc/pgx/v5"
 "github.com/jackc/pgx/v5/pgxpool"
 "github.com/redis/go-redis/v9"
 "golang.org/x/crypto/bcrypt"
)

func main() {
 ctx := context.Background()
 db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
 if err != nil { log.Fatal(err) }
 defer db.Close()
 _, err = db.Exec(ctx, `CREATE TABLE IF NOT EXISTS accounts (id text PRIMARY KEY, name text UNIQUE NOT NULL, password bytea NOT NULL, state jsonb NOT NULL DEFAULT '{"warehouses":[],"products":[]}');
 CREATE TABLE IF NOT EXISTS commands (account_id text REFERENCES accounts(id), id text, PRIMARY KEY(account_id,id));`)
 if err != nil { log.Fatal(err) }
 cache := redis.NewClient(&redis.Options{Addr:os.Getenv("REDIS_ADDR")})
 defer cache.Close()
 router := gin.Default()
 router.MaxMultipartMemory = 1 << 20
 router.Use(func(c *gin.Context) {
  c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 12<<20)
  origin := c.GetHeader("Origin")
  switch origin {
  case "http://localhost:5173","http://localhost:5174","http://localhost:5175","http://127.0.0.1:5173","http://127.0.0.1:5174","http://127.0.0.1:5175":
   c.Header("Access-Control-Allow-Origin",origin)
   c.Header("Vary","Origin")
   c.Header("Access-Control-Allow-Headers","Authorization, Content-Type, Idempotency-Key")
   c.Header("Access-Control-Expose-Headers","Retry-After")
   c.Header("Access-Control-Allow-Methods","GET, POST, PUT, DELETE, OPTIONS")
  }
  if c.Request.Method == "OPTIONS" { c.AbortWithStatus(204); return }
  c.Next()
 })
 fail := func(c *gin.Context, status int, message string) { c.JSON(status,gin.H{"error":message}) }
 router.NoRoute(func(c *gin.Context) { fail(c,404,"资源不存在") })
 router.POST("/api/captchas",func(c *gin.Context) {
  answer,picture,err:=makeCaptcha()
  if err!=nil { fail(c,500,"验证码生成失败"); return }
  id:=token()
  if cache.Set(c.Request.Context(),"captcha:"+id,answer,3*time.Minute).Err()!=nil {
   fail(c,503,"验证码服务暂不可用"); return
  }
  c.Header("Cache-Control","no-store")
  c.JSON(201,gin.H{"id":id,"image":picture})
 })
 auth := func(register bool) gin.HandlerFunc {
  return func(c *gin.Context) {
   var input struct { Name string `json:"name" binding:"required"`; Password string `json:"password" binding:"required"`; CaptchaID string `json:"captchaId"`; CaptchaAnswer string `json:"captchaAnswer"` }
   if c.ShouldBindJSON(&input) != nil { fail(c,400,"请输入账户和密码"); return }
   input.Name = strings.TrimSpace(input.Name)
   if input.Name == "" || len(input.Name)>120 || (register && (len(input.Password)<8 || len(input.Password)>72)) { fail(c,400,"账户无效或密码长度不符合要求"); return }
   request := c.Request.Context()
   answer:=strings.TrimSpace(input.CaptchaAnswer)
   if len(input.CaptchaID)!=64 || len(answer)!=6 { fail(c,400,"请输入图形验证码"); return }
   expected,err:=cache.GetDel(request,"captcha:"+input.CaptchaID).Result()
   if err!=nil && !errors.Is(err,redis.Nil) { fail(c,503,"验证码服务暂不可用"); return }
   if expected!=answer || err!=nil { fail(c,400,"验证码错误或已失效，请重试"); return }
   var account string
   if register {
    hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
    if err != nil { fail(c,500,"无法创建账户"); return }
    err = db.QueryRow(request,"INSERT INTO accounts(id,name,password) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING RETURNING id",token(),input.Name,hash).Scan(&account)
    if errors.Is(err,pgx.ErrNoRows) { fail(c,409,"账户已存在"); return }
    if err != nil { fail(c,500,"无法创建账户"); return }
   } else {
    var hash []byte
    err := db.QueryRow(request,"SELECT id,password FROM accounts WHERE name=$1",input.Name).Scan(&account,&hash)
     if errors.Is(err,pgx.ErrNoRows) { fail(c,401,"账户或密码错误"); return }
    if err!=nil { fail(c,500,"登录暂不可用"); return }
    checkLock := func(action string) bool {
     remaining,err:=loginLock(request,cache,account,action)
     if err!=nil { fail(c,503,"登录服务暂不可用"); return false }
     if remaining>0 {
      seconds:=int((remaining+time.Second-1)/time.Second)
      c.Header("Retry-After",strconv.Itoa(seconds))
      c.JSON(429,gin.H{"error":"密码错误次数过多，账号暂时锁定，请在 "+strconv.Itoa((seconds+59)/60)+" 分钟后重试","retryAfter":seconds})
      return false
     }
     return true
    }
    if !checkLock("check") { return }
    if len(input.Password)>72 || bcrypt.CompareHashAndPassword(hash,[]byte(input.Password))!=nil {
     if checkLock("failure") { fail(c,401,"账户或密码错误") }
     return
    }
    if !checkLock("success") { return }
   }
   session := token()
   if cache.Set(request,"session:"+session,account,24*time.Hour).Err()!=nil { fail(c,503,"登录服务暂不可用"); return }
   c.JSON(201,gin.H{"token":session,"name":input.Name})
  }
 }
 router.POST("/api/accounts",auth(true))
 router.POST("/api/sessions",auth(false))
 api := router.Group("/api",func(c *gin.Context) {
  session, ok := strings.CutPrefix(c.GetHeader("Authorization"),"Bearer ")
  if !ok || len(session)!=64 { c.AbortWithStatusJSON(401,gin.H{"error":"请登录"}); return }
  account, err := cache.Get(c.Request.Context(),"session:"+session).Result()
  if err != nil { c.AbortWithStatusJSON(401,gin.H{"error":"会话无效"}); return }
  c.Set("account",account)
  c.Set("session",session)
  c.Next()
 })
 api.DELETE("/sessions/current",func(c *gin.Context) {
  if cache.Del(c.Request.Context(),"session:"+c.GetString("session")).Err()!=nil { fail(c,503,"无法注销会话"); return }
  c.Status(204)
 })
 read := func(c *gin.Context) {
  var state []byte
  if db.QueryRow(c.Request.Context(),"SELECT state FROM accounts WHERE id=$1",c.GetString("account")).Scan(&state)!=nil { fail(c,500,"无法读取库存"); return }
  var inventory State
  if json.Unmarshal(state, &inventory) != nil { fail(c,500,"库存数据无效"); return }
  inventory.initCatalog()
  readResource(c, inventory)
 }
 for _, path := range []string{"/inventory","/warehouses","/warehouses/:id","/warehouses/:id/stock","/warehouses/:id/movements","/products","/products/:id","/products/:id/skus","/skus/:id","/categories","/units"} {
  api.GET(path,read)
 }
 write := func(c *gin.Context) {
  key := strings.TrimSpace(c.GetHeader("Idempotency-Key"))
  if len(key)>80 { fail(c,400,"无效的幂等键"); return }
  if key=="" { key=token() }
  request, account := c.Request.Context(), c.GetString("account")
  tx, err := db.Begin(request)
  if err != nil { fail(c,500,"无法开始库存操作"); return }
  defer tx.Rollback(request)
  var data []byte
  if tx.QueryRow(request,"SELECT state FROM accounts WHERE id=$1 FOR UPDATE",account).Scan(&data)!=nil { fail(c,500,"无法锁定库存"); return }
  inserted, err := tx.Exec(request,"INSERT INTO commands(account_id,id) VALUES($1,$2) ON CONFLICT DO NOTHING",account,key)
  if err != nil { fail(c,500,"无法登记操作"); return }

  var state State
  if json.Unmarshal(data,&state)!=nil { fail(c,500,"库存数据无效"); return }
  state.initCatalog()
  if inserted.RowsAffected()==0 {
   if c.Request.Method=="DELETE" { c.Status(204) } else { c.JSON(200,state) }
   return
  }
  if !writeResource(c,&state) { return }
  data, err = json.Marshal(state)
  if err != nil { fail(c,500,"无法编码库存"); return }
  if _,err = tx.Exec(request,"UPDATE accounts SET state=$1::jsonb WHERE id=$2",string(data),account); err!=nil { fail(c,500,"无法保存库存"); return }
  if tx.Commit(request)!=nil { fail(c,500,"无法确认库存事务"); return }
  if c.Request.Method=="DELETE" { c.Status(204); return }
  status := http.StatusOK
  if c.Request.Method=="POST" { status=http.StatusCreated }
  c.Data(status,"application/json",data)
 }
 for _, path := range []string{"/categories","/units","/warehouses","/products","/products/:id/skus","/warehouses/:id/receipts","/warehouses/:id/sales","/warehouses/:id/returns","/warehouses/:id/counts","/warehouses/:id/recoveries","/warehouses/:id/products/:product/imports","/warehouses/:id/products/:product/exports","/warehouses/:id/products/:product/skus"} {
  api.POST(path,write)
 }
 api.PUT("/warehouses/:id/skus/:sku",write)
 api.PUT("/warehouses/:id/products/:product/skus/:sku",write)
 api.PUT("/warehouses/:id/products/:product",write)
 for _, path := range []string{"/products/:id","/skus/:id"} {
  api.PUT(path,write)
  api.DELETE(path,write)
 }
 if err := router.Run(":8080"); err != nil { log.Fatal(err) }
}
