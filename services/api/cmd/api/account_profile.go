package main

import (
	"errors"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"
)

func registerProfileRoutes(api *gin.RouterGroup, db *pgxpool.Pool, cache *redis.Client) {
	api.GET("/accounts/current", func(c *gin.Context) {
		id := c.GetString("account")
		var name string
		if err := db.QueryRow(c.Request.Context(), "SELECT name FROM accounts WHERE id=$1", id).Scan(&name); err != nil {
			spaceError(c, 503, "无法读取个人信息")
			return
		}
		c.JSON(200, gin.H{"id": id, "name": name, "spaceId": id})
	})
	api.PUT("/accounts/current/password", func(c *gin.Context) {
		var input struct{ CurrentPassword, NewPassword string }
		if !bindResource(c, &input) {
			return
		}
		if len(input.CurrentPassword) == 0 || len(input.CurrentPassword) > 72 || len(input.NewPassword) < 8 || len(input.NewPassword) > 72 || input.CurrentPassword == input.NewPassword {
			spaceError(c, 400, "请填写当前密码及不同的 8 至 72 字节新密码")
			return
		}
		ctx, id := c.Request.Context(), c.GetString("account")
		key := "password:" + id
		check := func(action string) bool {
			remaining, err := loginLock(ctx, cache, key, action)
			if err != nil {
				spaceError(c, 503, "密码验证暂不可用")
				return false
			}
			if remaining > 0 {
				spaceError(c, 429, "尝试次数过多，请稍后再试")
				return false
			}
			return true
		}
		if !check("check") {
			return
		}
		var oldHash []byte
		var version string
		err := db.QueryRow(ctx, "SELECT password,session_version::text FROM accounts WHERE id=$1 AND NOT disabled", id).Scan(&oldHash, &version)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && version != c.GetString("sessionVersion") {
			spaceError(c, 401, "会话无效")
			return
		}
		if err != nil {
			spaceError(c, 503, "无法验证密码")
			return
		}
		if bcrypt.CompareHashAndPassword(oldHash, []byte(input.CurrentPassword)) != nil {
			if check("failure") {
				spaceError(c, 400, "当前密码不正确")
			}
			return
		}
		if !check("success") {
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
		if err != nil {
			spaceError(c, 503, "无法修改密码")
			return
		}
		result, err := db.Exec(ctx, "UPDATE accounts SET password=$1,session_version=session_version+1 WHERE id=$2 AND session_version::text=$3 AND NOT disabled", hash, id, version)
		if err != nil {
			spaceError(c, 503, "无法修改密码")
			return
		}
		if result.RowsAffected() == 0 {
			spaceError(c, 401, "会话无效")
			return
		}
		c.Status(204)
	})
}
