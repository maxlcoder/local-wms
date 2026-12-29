package main

import (
	"errors"
	"slices"
	"strings"

	"github.com/casbin/casbin/v2"
	"github.com/casbin/casbin/v2/model"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const platformRBACModel = `
[request_definition]
r = sub, obj, act

[policy_definition]
p = sub, obj, act

[role_definition]
g = _, _

[policy_effect]
e = some(where (p.eft == allow))

[matchers]
m = g(r.sub, p.sub) && r.obj == p.obj && r.act == p.act
`

type platformAuthorization struct {
	subject    string
	superAdmin bool
	enforcer   *casbin.Enforcer
}

func newPlatformAuthorization(admin string, superAdmin bool, roles []platformRole) (*platformAuthorization, error) {
	access := &platformAuthorization{subject: "admin:" + admin, superAdmin: superAdmin}
	if superAdmin {
		return access, nil
	}
	rbac, err := model.NewModelFromString(platformRBACModel)
	if err != nil {
		return nil, err
	}
	access.enforcer, err = casbin.NewEnforcer(rbac)
	if err != nil {
		return nil, err
	}

	var memberships, policies [][]string
	for _, role := range roles {
		subject := "role:" + role.ID
		memberships = append(memberships, []string{access.subject, subject})
		for _, permission := range role.Permissions {
			if !slices.Contains(platformPermissions, permission) {
				continue
			}
			resource, action, _ := strings.Cut(permission, ".")
			policies = append(policies, []string{subject, resource, action})
		}
	}
	if _, err := access.enforcer.AddPolicies(policies); err != nil {
		return nil, err
	}
	if _, err := access.enforcer.AddGroupingPolicies(memberships); err != nil {
		return nil, err
	}
	return access, nil
}

func (a *platformAuthorization) allows(permission string) (bool, error) {
	if permission == "access.manage" {
		return a.superAdmin, nil
	}
	if !slices.Contains(platformPermissions, permission) {
		return false, nil
	}
	if a.superAdmin {
		return true, nil
	}
	resource, action, _ := strings.Cut(permission, ".")
	return a.enforcer.Enforce(a.subject, resource, action)
}

func (a *platformAuthorization) effectivePermissions() ([]string, error) {
	if a.superAdmin {
		return slices.Clone(platformPermissions), nil
	}
	permissions := make([]string, 0, len(platformPermissions))
	for _, permission := range platformPermissions {
		allowed, err := a.allows(permission)
		if err != nil {
			return nil, err
		}
		if allowed {
			permissions = append(permissions, permission)
		}
	}
	slices.Sort(permissions)
	return permissions, nil
}

func getPlatformAuthorization(c *gin.Context) *platformAuthorization {
	value, _ := c.Get("platformAuthorization")
	access, _ := value.(*platformAuthorization)
	return access
}

func requirePlatformPermission(permission string) gin.HandlerFunc {
	return func(c *gin.Context) {
		access := getPlatformAuthorization(c)
		if access == nil {
			c.AbortWithStatusJSON(503, gin.H{"error": "无法读取平台权限"})
			return
		}
		allowed, err := access.allows(permission)
		if err != nil {
			c.AbortWithStatusJSON(503, gin.H{"error": "无法计算平台权限"})
			return
		}
		if !allowed {
			c.AbortWithStatusJSON(403, gin.H{"error": "没有此平台操作权限"})
			return
		}
		c.Next()
	}
}

func loadPlatformAccess(c *gin.Context, db *pgxpool.Pool, admin string) bool {
	var super bool
	var roles []platformRole
	err := db.QueryRow(c.Request.Context(), `SELECT a.super_admin, COALESCE((
	 SELECT jsonb_agg(jsonb_build_object('id',r.id,'permissions',r.permissions))
	 FROM platform_admin_roles ar JOIN platform_roles r ON r.id=ar.role_id
	 WHERE ar.admin_id=a.id
	), '[]'::jsonb) FROM platform_admins a WHERE a.id=$1`, admin).Scan(&super, &roles)
	if errors.Is(err, pgx.ErrNoRows) {
		c.AbortWithStatusJSON(401, gin.H{"error": "平台会话无效"})
		return false
	}
	if err != nil {
		c.AbortWithStatusJSON(503, gin.H{"error": "无法读取平台权限"})
		return false
	}
	access, err := newPlatformAuthorization(admin, super, roles)
	if err != nil {
		c.AbortWithStatusJSON(503, gin.H{"error": "无法加载平台授权规则"})
		return false
	}
	c.Set("platformAuthorization", access)
	return true
}
