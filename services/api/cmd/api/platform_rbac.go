package main

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

const platformRBACSchema = `
ALTER TABLE platform_admins ADD COLUMN IF NOT EXISTS super_admin boolean NOT NULL DEFAULT true;
ALTER TABLE platform_admins ALTER COLUMN super_admin SET DEFAULT false;
CREATE TABLE IF NOT EXISTS platform_roles (
 id text PRIMARY KEY, name text UNIQUE NOT NULL, permissions text[] NOT NULL
);
CREATE TABLE IF NOT EXISTS platform_admin_roles (
 admin_id text REFERENCES platform_admins(id), role_id text REFERENCES platform_roles(id),
 PRIMARY KEY(admin_id,role_id)
);
CREATE TABLE IF NOT EXISTS platform_access_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 admin_id text NOT NULL REFERENCES platform_admins(id),
 action text NOT NULL, target_id text NOT NULL, detail jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
`

var platformPermissions = []string{"accounts.read", "accounts.status", "spaces.read", "audit.read"}

type platformRole struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Permissions []string `json:"permissions"`
}

func (r *platformRole) valid() bool {
	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" || len([]rune(r.Name)) > 60 || r.Permissions == nil {
		return false
	}
	seen := map[string]bool{}
	for _, p := range platformPermissions {
		seen[p] = false
	}
	for _, p := range r.Permissions {
		duplicate, exists := seen[p]
		if !exists || duplicate {
			return false
		}
		seen[p] = true
	}
	return true
}

func registerPlatformAccessRoutes(secured *gin.RouterGroup, db *pgxpool.Pool) {
	secured.GET("/sessions/current", func(c *gin.Context) {
		access := getPlatformAuthorization(c)
		permissions, err := access.effectivePermissions()
		if err != nil {
			spaceError(c, 503, "无法计算平台权限")
			return
		}
		c.JSON(200, gin.H{"superAdmin": access.superAdmin, "permissions": permissions})
	})
	access := secured.Group("", requirePlatformPermission("access.manage"))
	access.GET("/roles", func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',name,'permissions',permissions) ORDER BY name),'[]') FROM platform_roles`)
	})
	access.GET("/administrators", func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'superAdmin',a.super_admin,'roleIds',
		 ARRAY(SELECT role_id FROM platform_admin_roles ar WHERE ar.admin_id=a.id ORDER BY role_id)) ORDER BY a.name),'[]') FROM platform_admins a`)
	})
	access.GET("/access-audit-events", func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'adminName',a.name,'action',e.action,'targetId',e.target_id,
		 'detail',e.detail,'time',e.occurred_at) ORDER BY e.id DESC),'[]')
		 FROM (SELECT * FROM platform_access_audit ORDER BY id DESC LIMIT 200) e JOIN platform_admins a ON a.id=e.admin_id`)
	})
	access.POST("/administrators", func(c *gin.Context) {
		var input struct{ Name, Password string }
		if !bindResource(c, &input) {
			return
		}
		name := strings.TrimSpace(input.Name)
		if name == "" || len(name) > 120 || len(input.Password) < 12 || len(input.Password) > 72 {
			spaceError(c, 400, "请输入有效账号及 12 至 72 字节的密码")
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
		if err != nil {
			spaceError(c, 500, "无法创建管理员")
			return
		}
		id := token()
		platformAccessWrite(c, db, "administrator.created", id, gin.H{"name": name}, 201, gin.H{"id": id, "name": name}, func(tx pgx.Tx) (bool, error) {
			_, err := tx.Exec(c.Request.Context(), "INSERT INTO platform_admins(id,name,password) VALUES($1,$2,$3)", id, name, hash)
			return true, err
		})
	})
	for _, method := range []string{"POST", "PUT", "DELETE"} {
		path := "/roles/:id"
		if method == "POST" {
			path = "/roles"
		}
		access.Handle(method, path, func(c *gin.Context) {
			var role platformRole
			if method != "DELETE" && (!bindResource(c, &role) || !validatePlatformRole(c, &role)) {
				return
			}
			role.ID = c.Param("id")
			if method == "POST" {
				role.ID = token()
			}
			action, status := "role.updated", 200
			if method == "POST" {
				action, status = "role.created", 201
			}
			if method == "DELETE" {
				action, status = "role.deleted", 204
			}
			detail := gin.H{"name": role.Name, "permissions": role.Permissions}
			platformAccessWrite(c, db, action, role.ID, detail, status, role, func(tx pgx.Tx) (bool, error) {
				ctx := c.Request.Context()
				switch method {
				case "POST":
					_, err := tx.Exec(ctx, "INSERT INTO platform_roles VALUES($1,$2,$3)", role.ID, role.Name, role.Permissions)
					return true, err
				case "PUT":
					var name string
					var permissions []string
					if err := tx.QueryRow(ctx, "SELECT name,permissions FROM platform_roles WHERE id=$1 FOR UPDATE", role.ID).Scan(&name, &permissions); err != nil {
						return false, err
					}
					if name == role.Name && equalPermissionSets(permissions, role.Permissions) {
						return false, nil
					}
					_, err := tx.Exec(ctx, "UPDATE platform_roles SET name=$2,permissions=$3 WHERE id=$1", role.ID, role.Name, role.Permissions)
					return true, err
				default:
					if err := tx.QueryRow(ctx, "SELECT name,permissions FROM platform_roles WHERE id=$1 FOR UPDATE", role.ID).Scan(&role.Name, &role.Permissions); err != nil {
						return false, err
					}
					detail["name"], detail["permissions"] = role.Name, role.Permissions
					_, err := tx.Exec(ctx, "DELETE FROM platform_roles WHERE id=$1", role.ID)
					return true, err
				}
			})
		})
	}
	for _, method := range []string{"PUT", "DELETE"} {
		access.Handle(method, "/administrators/:id/roles/:roleId", func(c *gin.Context) {
			ctx := c.Request.Context()
			id, roleID := c.Param("id"), c.Param("roleId")
			action := "role.assigned"
			if method == "DELETE" {
				action = "role.revoked"
			}
			detail := gin.H{"roleId": roleID}
			platformAccessWrite(c, db, action, id, detail, 204, nil, func(tx pgx.Tx) (bool, error) {
				var super bool
				var name, roleName string
				if err := tx.QueryRow(ctx, "SELECT name,super_admin FROM platform_admins WHERE id=$1 FOR UPDATE", id).Scan(&name, &super); err != nil {
					return false, err
				}
				if super {
					return false, errProtectedAdmin
				}
				if err := tx.QueryRow(ctx, "SELECT name FROM platform_roles WHERE id=$1 FOR KEY SHARE", roleID).Scan(&roleName); err != nil {
					return false, err
				}
				detail["name"], detail["roleName"] = name, roleName
				query := "INSERT INTO platform_admin_roles VALUES($1,$2) ON CONFLICT DO NOTHING"
				if method == "DELETE" {
					query = "DELETE FROM platform_admin_roles WHERE admin_id=$1 AND role_id=$2"
				}
				result, err := tx.Exec(ctx, query, id, roleID)
				return result.RowsAffected() > 0, err
			})
		})
	}
}

var errProtectedAdmin = errors.New("超级管理员的权限由系统固定")

func validatePlatformRole(c *gin.Context, role *platformRole) bool {
	if role.valid() {
		return true
	}
	spaceError(c, 400, "请输入有效角色名称并选择有效权限")
	return false
}

func equalPermissionSets(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	set := make(map[string]bool, len(a))
	for _, p := range a {
		set[p] = true
	}
	for _, p := range b {
		if !set[p] {
			return false
		}
	}
	return true
}

func platformAccessWrite(c *gin.Context, db *pgxpool.Pool, action, id string, detail gin.H, status int, response any, write func(pgx.Tx) (bool, error)) {
	ctx := c.Request.Context()
	tx, err := db.Begin(ctx)
	if err != nil {
		spaceError(c, 500, "无法保存平台权限")
		return
	}
	defer tx.Rollback(ctx)
	changed, err := write(tx)
	if err != nil {
		var pgErr *pgconn.PgError
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			missing(c)
		case errors.Is(err, errProtectedAdmin):
			spaceError(c, 409, err.Error())
		case errors.As(err, &pgErr) && pgErr.Code == "23505":
			spaceError(c, 409, "名称已使用")
		case errors.As(err, &pgErr) && pgErr.Code == "23503":
			spaceError(c, 409, "角色仍分配给管理员")
		default:
			spaceError(c, 500, "无法保存平台权限")
		}
		return
	}
	if changed {
		if _, err = tx.Exec(ctx, "INSERT INTO platform_access_audit(admin_id,action,target_id,detail) VALUES($1,$2,$3,$4)", c.GetString("platformAdmin"), action, id, detail); err != nil {
			spaceError(c, 500, "无法保存权限审计")
			return
		}
	}
	if tx.Commit(ctx) != nil {
		spaceError(c, 500, "无法确认权限变更")
		return
	}
	if status == 204 {
		c.Status(status)
		return
	}
	c.JSON(status, response)
}
