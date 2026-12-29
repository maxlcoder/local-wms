package main

import (
	"bufio"
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

const platformSchema = `
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS disabled boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS session_version bigint NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS platform_admins (
 id text PRIMARY KEY, name text UNIQUE NOT NULL, password bytea NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 admin_id text NOT NULL REFERENCES platform_admins(id),
 account_id text NOT NULL REFERENCES accounts(id),
 disabled boolean NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
`

func createPlatformAdmin(ctx context.Context, db *pgxpool.Pool, name string) error {
	name = strings.TrimSpace(name)
	scanner := bufio.NewScanner(os.Stdin)
	if name == "" || len(name) > 120 || !scanner.Scan() {
		return errors.New("请输入管理员名称，并从标准输入传入一行密码")
	}
	password := scanner.Bytes()
	if len(password) < 12 || len(password) > 72 {
		return errors.New("平台管理员密码必须为 12 至 72 字节")
	}
	hash, err := bcrypt.GenerateFromPassword(password, bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, "INSERT INTO platform_admins(id,name,password,super_admin) VALUES($1,$2,$3,true)", token(), name, hash)
	return err
}

func registerPlatformRoutes(router *gin.Engine, db *pgxpool.Pool, cache *redis.Client) {
	platform := router.Group("/api/platform")
	platform.POST("/sessions", func(c *gin.Context) {
		var input struct{ Name, Password, CaptchaID, CaptchaAnswer string }
		if !bindResource(c, &input) {
			return
		}
		name := strings.TrimSpace(input.Name)
		if name == "" || len(name) > 120 || len(input.Password) > 72 || len(input.CaptchaID) != 64 || len(input.CaptchaAnswer) != 6 {
			spaceError(c, 400, "请输入有效的账户、密码和验证码")
			return
		}
		ctx := c.Request.Context()
		answer, err := cache.GetDel(ctx, "captcha:"+input.CaptchaID).Result()
		if err != nil && !errors.Is(err, redis.Nil) {
			spaceError(c, 503, "验证码服务暂不可用")
			return
		}
		if err != nil || answer != input.CaptchaAnswer {
			spaceError(c, 400, "验证码错误或已失效")
			return
		}
		var id string
		var hash []byte
		err = db.QueryRow(ctx, "SELECT id,password FROM platform_admins WHERE name=$1", name).Scan(&id, &hash)
		if errors.Is(err, pgx.ErrNoRows) {
			spaceError(c, 401, "账户或密码错误")
			return
		}
		if err != nil {
			spaceError(c, 503, "登录服务暂不可用")
			return
		}
		check := func(action string) bool {
			remaining, err := loginLock(ctx, cache, "platform:"+id, action)
			if err != nil {
				spaceError(c, 503, "登录服务暂不可用")
				return false
			}
			if remaining > 0 {
				c.Header("Retry-After", strconv.Itoa(int((remaining+time.Second-1)/time.Second)))
				spaceError(c, 429, "登录尝试次数过多，请稍后重试")
				return false
			}
			return true
		}
		if !check("check") {
			return
		}
		if bcrypt.CompareHashAndPassword(hash, []byte(input.Password)) != nil {
			if check("failure") {
				spaceError(c, 401, "账户或密码错误")
			}
			return
		}
		if !check("success") {
			return
		}
		session := token()
		if cache.Set(ctx, "platform-session:"+session, id, 8*time.Hour).Err() != nil {
			spaceError(c, 503, "登录服务暂不可用")
			return
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(201, gin.H{"token": session, "name": name})
	})
	secured := platform.Group("", func(c *gin.Context) {
		session, ok := strings.CutPrefix(c.GetHeader("Authorization"), "Bearer ")
		if !ok || len(session) != 64 {
			c.AbortWithStatusJSON(401, gin.H{"error": "请登录平台后台"})
			return
		}
		admin, err := cache.Get(c.Request.Context(), "platform-session:"+session).Result()
		if err != nil {
			c.AbortWithStatusJSON(401, gin.H{"error": "平台会话无效"})
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Set("platformAdmin", admin)
		c.Set("platformSession", session)
		if loadPlatformAccess(c,db,admin) {c.Next()}
	})
	secured.DELETE("/sessions/current", func(c *gin.Context) {
		if cache.Del(c.Request.Context(), "platform-session:"+c.GetString("platformSession")).Err() != nil {
			spaceError(c, 503, "无法注销会话")
			return
		}
		c.Status(204)
	})
	registerPlatformAccessRoutes(secured,db)
	secured.GET("/accounts", requirePlatformPermission("accounts.read"), func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',name,'disabled',disabled) ORDER BY name),'[]') FROM accounts`)
	})
	secured.GET("/spaces", requirePlatformPermission("spaces.read"), func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'ownerName',a.name,
    'warehouseCount',jsonb_array_length(COALESCE(a.state->'warehouses','[]')),
    'memberCount',(SELECT count(*) FROM space_members m WHERE m.space_id=s.id)) ORDER BY a.name),'[]')
    FROM spaces s JOIN accounts a ON a.id=s.owner_account_id`)
	})
	secured.GET("/audit-events", requirePlatformPermission("audit.read"), func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'adminName',p.name,'accountName',a.name,
    'disabled',e.disabled,'time',e.occurred_at) ORDER BY e.id DESC),'[]')
    FROM (SELECT * FROM platform_audit ORDER BY id DESC LIMIT 200) e
    JOIN platform_admins p ON p.id=e.admin_id JOIN accounts a ON a.id=e.account_id`)
	})
	secured.PATCH("/accounts/:id", requirePlatformPermission("accounts.status"), func(c *gin.Context) {
		var input struct{ Disabled *bool }
		if !bindResource(c, &input) {
			return
		}
		if input.Disabled == nil {
			spaceError(c, 400, "缺少账户状态")
			return
		}
		ctx := c.Request.Context()
		tx, err := db.Begin(ctx)
		if err != nil {
			spaceError(c, 500, "无法更新账户")
			return
		}
		defer tx.Rollback(ctx)
		id := c.Param("id")
		var name string
		var disabled bool
		err = tx.QueryRow(ctx, "SELECT name,disabled FROM accounts WHERE id=$1 FOR UPDATE", id).Scan(&name, &disabled)
		if errors.Is(err, pgx.ErrNoRows) {
			missing(c)
			return
		}
		if err != nil {
			spaceError(c, 500, "无法读取账户")
			return
		}
		if disabled != *input.Disabled {
			if _, err = tx.Exec(ctx, "UPDATE accounts SET disabled=$2,session_version=session_version+1 WHERE id=$1", id, *input.Disabled); err != nil {
				spaceError(c, 500, "无法更新账户")
				return
			}
			if _, err = tx.Exec(ctx, "INSERT INTO platform_audit(admin_id,account_id,disabled) VALUES($1,$2,$3)", c.GetString("platformAdmin"), id, *input.Disabled); err != nil {
				spaceError(c, 500, "无法保存平台审计")
				return
			}
		}
		if tx.Commit(ctx) != nil {
			spaceError(c, 500, "无法确认账户更新")
			return
		}
		c.JSON(200, gin.H{"id": id, "name": name, "disabled": *input.Disabled})
	})
}
