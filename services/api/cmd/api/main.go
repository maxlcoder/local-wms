package main

import (
 "context"
 "encoding/json"
 "errors"
 "log"
 "net/http"
 "os"
 "strings"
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
  c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
  origin := c.GetHeader("Origin")
  switch origin {
  case "http://localhost:5173","http://localhost:5174","http://localhost:5175","http://127.0.0.1:5173","http://127.0.0.1:5174","http://127.0.0.1:5175":
   c.Header("Access-Control-Allow-Origin",origin)
   c.Header("Vary","Origin")
   c.Header("Access-Control-Allow-Headers","Authorization, Content-Type")
   c.Header("Access-Control-Allow-Methods","GET, POST, OPTIONS")
  }
  if c.Request.Method == "OPTIONS" { c.AbortWithStatus(204); return }
  c.Next()
 })
 fail := func(c *gin.Context, status int, message string) { c.JSON(status,gin.H{"error":message}) }
 auth := func(register bool) gin.HandlerFunc {
  return func(c *gin.Context) {
   var input struct { Name string `json:"name" binding:"required"`; Password string `json:"password" binding:"required"` }
   if c.ShouldBindJSON(&input) != nil { fail(c,400,"请输入账户和密码"); return }
   input.Name = strings.TrimSpace(input.Name)
   if input.Name == "" || len(input.Name)>120 || len(input.Password)<8 || len(input.Password)>72 { fail(c,400,"账户无效或密码长度不符合要求"); return }
   request := c.Request.Context()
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
    if err != nil || bcrypt.CompareHashAndPassword(hash,[]byte(input.Password)) != nil { fail(c,401,"账户或密码错误"); return }
   }
   session := token()
   if cache.Set(request,"session:"+session,account,24*time.Hour).Err()!=nil { fail(c,503,"登录服务暂不可用"); return }
   c.JSON(200,gin.H{"token":session,"name":input.Name})
  }
 }
 router.POST("/api/register",auth(true))
 router.POST("/api/login",auth(false))
 api := router.Group("/api",func(c *gin.Context) {
  session, ok := strings.CutPrefix(c.GetHeader("Authorization"),"Bearer ")
  if !ok || len(session)!=64 { c.AbortWithStatusJSON(401,gin.H{"error":"请登录"}); return }
  account, err := cache.Get(c.Request.Context(),"session:"+session).Result()
  if err != nil { c.AbortWithStatusJSON(401,gin.H{"error":"会话无效"}); return }
  c.Set("account",account)
  c.Set("session",session)
  c.Next()
 })
 api.POST("/logout",func(c *gin.Context) {
  if cache.Del(c.Request.Context(),"session:"+c.GetString("session")).Err()!=nil { fail(c,503,"无法注销会话"); return }
  c.Status(204)
 })
 api.GET("/state",func(c *gin.Context) {
  var state []byte
  if db.QueryRow(c.Request.Context(),"SELECT state FROM accounts WHERE id=$1",c.GetString("account")).Scan(&state)!=nil { fail(c,500,"无法读取库存"); return }
  c.Data(200,"application/json",state)
 })
 api.POST("/commands",func(c *gin.Context) {
  var command Command
  if c.ShouldBindJSON(&command)!=nil { fail(c,400,"操作数据无效"); return }
  request, account := c.Request.Context(), c.GetString("account")
  tx, err := db.Begin(request)
  if err != nil { fail(c,500,"无法开始库存操作"); return }
  defer tx.Rollback(request)
  var data []byte
  if tx.QueryRow(request,"SELECT state FROM accounts WHERE id=$1 FOR UPDATE",account).Scan(&data)!=nil { fail(c,500,"无法锁定库存"); return }
  inserted, err := tx.Exec(request,"INSERT INTO commands(account_id,id) VALUES($1,$2) ON CONFLICT DO NOTHING",account,command.ID)
  if err != nil { fail(c,500,"无法登记操作"); return }
  if inserted.RowsAffected()==0 { c.Data(200,"application/json",data); return }
  var state State
  if json.Unmarshal(data,&state)!=nil { fail(c,500,"库存数据无效"); return }
  if err := apply(&state,command); err != nil { fail(c,400,err.Error()); return }
  data, err = json.Marshal(state)
  if err != nil { fail(c,500,"无法编码库存"); return }
  if _,err = tx.Exec(request,"UPDATE accounts SET state=$1::jsonb WHERE id=$2",string(data),account); err!=nil { fail(c,500,"无法保存库存"); return }
  if tx.Commit(request)!=nil { fail(c,500,"无法确认库存事务"); return }
  c.Data(200,"application/json",data)
 })
 if err := router.Run(":8080"); err != nil { log.Fatal(err) }
}
