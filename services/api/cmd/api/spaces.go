package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const spaceSchema = `
CREATE TABLE IF NOT EXISTS spaces (id text PRIMARY KEY, owner_account_id text UNIQUE NOT NULL REFERENCES accounts(id));
INSERT INTO spaces SELECT id,id FROM accounts ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS space_members (
 space_id text REFERENCES spaces(id), account_id text REFERENCES accounts(id), PRIMARY KEY(space_id,account_id)
);
CREATE TABLE IF NOT EXISTS space_invitations (
 id text PRIMARY KEY, space_id text NOT NULL REFERENCES spaces(id), account_id text NOT NULL REFERENCES accounts(id),
 status text NOT NULL DEFAULT 'pending', grants jsonb NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS pending_space_invitation ON space_invitations(space_id,account_id) WHERE status='pending';
CREATE TABLE IF NOT EXISTS warehouse_grants (
 space_id text, account_id text, warehouse_id text,
 role text NOT NULL CHECK(role IN ('viewer','operator','counter')),
 can_export boolean NOT NULL, can_recover boolean NOT NULL,
 PRIMARY KEY(space_id,account_id,warehouse_id),
 FOREIGN KEY(space_id,account_id) REFERENCES space_members(space_id,account_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS space_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, space_id text REFERENCES spaces(id),
 actor_account_id text REFERENCES accounts(id), warehouse_id text, action text NOT NULL,
 detail jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE commands ADD COLUMN IF NOT EXISTS fingerprint text;
CREATE TABLE IF NOT EXISTS member_commands (
 space_id text REFERENCES spaces(id), actor_account_id text REFERENCES accounts(id), id text,
 fingerprint text NOT NULL, PRIMARY KEY(space_id,actor_account_id,id)
);
`

type spaceGrant struct {
	WarehouseID string `json:"warehouseId"`
	Role        string `json:"role"`
	CanExport   bool   `json:"canExport"`
	CanRecover  bool   `json:"canRecover"`
}

func (g spaceGrant) valid() bool {
	return g.Role == "viewer" || g.Role == "operator" || g.Role == "counter"
}

func (g spaceGrant) allows(action string) bool {
	switch action {
	case "receipts", "sales", "returns":
		return g.Role == "operator"
	case "counts":
		return g.Role == "counter"
	case "recoveries":
		return g.CanRecover
	case "exports":
		return g.CanExport
	}
	return false
}

type spaceQuery interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func resourcePath(c *gin.Context) string {
	return strings.Replace(c.FullPath(), "/spaces/:spaceId", "", 1)
}

func spaceOwner(c *gin.Context, db spaceQuery) (string, bool) {
	if c.Param("spaceId") == "" {
		return c.GetString("account"), true
	}
	var owner string
	err := db.QueryRow(c.Request.Context(), "SELECT owner_account_id FROM spaces WHERE id=$1", c.Param("spaceId")).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", missing(c)
	}
	if err != nil {
		spaceError(c, 500, "无法读取空间")
		return "", false
	}
	return owner, true
}

func memberGrants(c *gin.Context, db spaceQuery) (map[string]spaceGrant, bool) {
	ctx := c.Request.Context()
	var exists bool
	err := db.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM space_members WHERE space_id=$1 AND account_id=$2)", c.Param("spaceId"), c.GetString("account")).Scan(&exists)
	if err != nil {
		spaceError(c, 500, "无法读取授权")
		return nil, false
	}
	if !exists {
		return nil, missing(c)
	}
	rows, err := db.Query(ctx, "SELECT warehouse_id,role,can_export,can_recover FROM warehouse_grants WHERE space_id=$1 AND account_id=$2", c.Param("spaceId"), c.GetString("account"))
	if err != nil {
		spaceError(c, 500, "无法读取授权")
		return nil, false
	}
	grants, err := pgx.CollectRows(rows, pgx.RowToStructByPos[spaceGrant])
	if err != nil {
		spaceError(c, 500, "无法读取授权")
		return nil, false
	}
	result := make(map[string]spaceGrant, len(grants))
	for _, grant := range grants {
		result[grant.WarehouseID] = grant
	}
	return result, true
}

func visibleState(state State, grants map[string]spaceGrant) State {
	if grants == nil {
		return state
	}
	visible := State{Warehouses: []Warehouse{}, Products: []SKU{}, Categories: []Category{}, Units: []string{}}
	categories := map[string]bool{}
	units := map[string]bool{}
	for _, warehouse := range state.Warehouses {
		if _, allowed := grants[warehouse.ID]; !allowed {
			continue
		}
		visible.Warehouses = append(visible.Warehouses, warehouse)
		for _, sku := range warehouse.SKUs {
			categories[sku.Category] = true
			units[sku.Unit] = true
		}
		for _, sku := range warehouse.ProductBasics {
			categories[sku.Category] = true
		}
	}
	parents := make(map[string]string, len(state.Categories))
	for _, category := range state.Categories {
		parents[category.Name] = category.Parent
	}
	for name := range categories {
		for parent := parents[name]; parent != "" && !categories[parent]; parent = parents[parent] {
			categories[parent] = true
		}
	}
	for _, category := range state.Categories {
		if categories[category.Name] {
			visible.Categories = append(visible.Categories, category)
		}
	}
	for _, unit := range state.Units {
		if units[unit] {
			visible.Units = append(visible.Units, unit)
		}
	}
	return visible
}

func spaceError(c *gin.Context, status int, message string) {
	c.JSON(status, gin.H{"error": message})
}

func listSpaceRows(c *gin.Context, db spaceQuery, query string, args ...any) {
	var result []byte
	if err := db.QueryRow(c.Request.Context(), query, args...).Scan(&result); err != nil {
		spaceError(c, 500, "无法读取空间资料")
		return
	}
	c.Data(200, "application/json", result)
}

func registerSpaceRoutes(api *gin.RouterGroup, db *pgxpool.Pool) {
	api.GET("/spaces", func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'name',a.name,'owned',s.owner_account_id=$1) ORDER BY (s.owner_account_id=$1) DESC,a.name),'[]') FROM spaces s JOIN accounts a ON a.id=s.owner_account_id WHERE s.owner_account_id=$1 OR EXISTS (SELECT 1 FROM space_members m WHERE m.space_id=s.id AND m.account_id=$1)`, c.GetString("account"))
	})
	api.GET("/invitations", func(c *gin.Context) {
		listSpaceRows(c, db, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',i.id,'spaceId',i.space_id,'name',a.name)),'[]') FROM space_invitations i JOIN spaces s ON s.id=i.space_id JOIN accounts a ON a.id=s.owner_account_id WHERE i.account_id=$1 AND i.status='pending'`, c.GetString("account"))
	})
	group := api.Group("/spaces/:spaceId")
	ownerList := func(query string) gin.HandlerFunc {
		return func(c *gin.Context) {
			owner, ok := spaceOwner(c, db)
			if !ok {
				return
			}
			if owner != c.GetString("account") {
				missing(c)
				return
			}
			listSpaceRows(c, db, query, c.Param("spaceId"))
		}
	}
	group.GET("/invitations", ownerList(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',i.id,'name',a.name,'status',i.status,'grants',i.grants) ORDER BY CASE i.status WHEN 'pending' THEN 0 ELSE 1 END,a.name,i.id),'[]') FROM space_invitations i JOIN accounts a ON a.id=i.account_id WHERE i.space_id=$1`))
	group.GET("/members", ownerList(`SELECT COALESCE(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'grants',(SELECT COALESCE(jsonb_agg(jsonb_build_object('warehouseId',g.warehouse_id,'role',g.role,'canExport',g.can_export,'canRecover',g.can_recover)),'[]') FROM warehouse_grants g WHERE g.space_id=m.space_id AND g.account_id=m.account_id))),'[]') FROM space_members m JOIN accounts a ON a.id=m.account_id WHERE m.space_id=$1`))
	group.GET("/audit-events", ownerList(`SELECT COALESCE(jsonb_agg(jsonb_build_object('actorAccountId',actor_account_id,'actorName',a.name,'warehouseId',warehouse_id,'action',action,'detail',detail,'time',occurred_at) ORDER BY events.id DESC),'[]') FROM (SELECT * FROM space_audit WHERE space_id=$1 ORDER BY id DESC LIMIT 200) events JOIN accounts a ON a.id=events.actor_account_id`))
	group.POST("/invitations", spaceMutation(db, "invite"))
	group.PUT("/invitations/:invitationId/acceptance", spaceMutation(db, "accept"))
	group.DELETE("/members/:accountId", spaceMutation(db, "remove"))
	group.PUT("/warehouses/:id/grants/:accountId", spaceMutation(db, "grant"))
	group.DELETE("/warehouses/:id/grants/:accountId", spaceMutation(db, "revoke"))
}

func saveGrant(ctx context.Context, tx pgx.Tx, space, account string, grant spaceGrant) error {
	_, err := tx.Exec(ctx, `INSERT INTO warehouse_grants VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(space_id,account_id,warehouse_id) DO UPDATE SET role=EXCLUDED.role,can_export=EXCLUDED.can_export,can_recover=EXCLUDED.can_recover`, space, account, grant.WarehouseID, grant.Role, grant.CanExport, grant.CanRecover)
	return err
}

func spaceMutation(db *pgxpool.Pool, action string) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		actor, space, target, warehouse := c.GetString("account"), c.Param("spaceId"), c.Param("accountId"), c.Param("id")
		owner, ok := spaceOwner(c, db)
		if !ok {
			return
		}
		if action != "accept" && actor != owner {
			missing(c)
			return
		}

		var invitation struct {
			Name   string
			Grants []spaceGrant
		}
		var grant spaceGrant
		switch action {
		case "invite":
			if !bindResource(c, &invitation) {
				return
			}
			invitation.Name = strings.TrimSpace(invitation.Name)
		case "grant":
			if !bindResource(c, &grant) {
				return
			}
			grant.WarehouseID = warehouse
		}

		tx, err := db.Begin(ctx)
		failed := func() { spaceError(c, 500, "无法保存空间授权") }
		if err != nil {
			failed()
			return
		}
		defer tx.Rollback(ctx)
		var data []byte
		if err = tx.QueryRow(ctx, "SELECT state FROM accounts WHERE id=$1 FOR UPDATE", owner).Scan(&data); err != nil {
			failed()
			return
		}
		var state State
		if json.Unmarshal(data, &state) != nil {
			failed()
			return
		}
		warehouseExists := func(id string) bool {
			for _, w := range state.Warehouses {
				if w.ID == id {
					return true
				}
			}
			return false
		}
		status := 204
		detail := gin.H{}
		switch action {
		case "invite":
			err = tx.QueryRow(ctx, "SELECT id FROM accounts WHERE name=$1", invitation.Name).Scan(&target)
			if errors.Is(err, pgx.ErrNoRows) {
				missing(c)
				return
			}
			if err != nil {
				failed()
				return
			}
			var member bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM space_members WHERE space_id=$1 AND account_id=$2)", space, target).Scan(&member); err != nil {
				failed()
				return
			}
			if member || target == owner {
				spaceError(c, 409, "该用户已在空间中")
				return
			}
			seen := map[string]bool{}
			for _, g := range invitation.Grants {
				if !g.valid() || !warehouseExists(g.WarehouseID) || seen[g.WarehouseID] {
					spaceError(c, 400, "仓库授权无效")
					return
				}
				seen[g.WarehouseID] = true
			}
			id := token()
			result, e := tx.Exec(ctx, "INSERT INTO space_invitations(id,space_id,account_id,grants) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", id, space, target, invitation.Grants)
			if e != nil {
				failed()
				return
			}
			if result.RowsAffected() == 0 {
				spaceError(c, 409, "邀请已存在")
				return
			}
			detail["id"], detail["grants"], status = id, invitation.Grants, 201
		case "accept":
			target = actor
			var inviteStatus string
			var grants []spaceGrant
			id := c.Param("invitationId")
			err = tx.QueryRow(ctx, "SELECT status,grants FROM space_invitations WHERE id=$1 AND space_id=$2 AND account_id=$3", id, space, actor).Scan(&inviteStatus, &grants)
			if errors.Is(err, pgx.ErrNoRows) || inviteStatus == "cancelled" {
				missing(c)
				return
			}
			if err != nil {
				failed()
				return
			}
			if inviteStatus == "accepted" {
				c.JSON(200, gin.H{"spaceId": space})
				return
			}
			for _, g := range grants {
				if !warehouseExists(g.WarehouseID) {
					spaceError(c, 409, "邀请包含已失效的仓库")
					return
				}
			}
			if _, err = tx.Exec(ctx, "INSERT INTO space_members VALUES($1,$2)", space, actor); err != nil {
				failed()
				return
			}
			for _, g := range grants {
				if saveGrant(ctx, tx, space, actor, g) != nil {
					failed()
					return
				}
			}
			_, err = tx.Exec(ctx, "UPDATE space_invitations SET status='accepted' WHERE id=$1", id)
			detail["spaceId"], detail["grants"], status = space, grants, 201
		case "remove":
			_, err = tx.Exec(ctx, "DELETE FROM space_members WHERE space_id=$1 AND account_id=$2", space, target)
			if err == nil {
				_, err = tx.Exec(ctx, "UPDATE space_invitations SET status='cancelled' WHERE space_id=$1 AND account_id=$2 AND status='pending'", space, target)
			}
		case "grant", "revoke":
			if !warehouseExists(warehouse) {
				missing(c)
				return
			}
			var member bool
			if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM space_members WHERE space_id=$1 AND account_id=$2)", space, target).Scan(&member); err != nil {
				failed()
				return
			}
			if !member {
				missing(c)
				return
			}
			if action == "grant" {
				if !grant.valid() {
					spaceError(c, 400, "仓库角色无效")
					return
				}
				err = saveGrant(ctx, tx, space, target, grant)
				detail["grant"] = grant
			} else {
				_, err = tx.Exec(ctx, "DELETE FROM warehouse_grants WHERE space_id=$1 AND account_id=$2 AND warehouse_id=$3", space, target, warehouse)
			}
		}
		if err != nil {
			failed()
			return
		}
		detail["accountId"] = target
		if _, err = tx.Exec(ctx, "INSERT INTO space_audit(space_id,actor_account_id,warehouse_id,action,detail) VALUES($1,$2,NULLIF($3,''),$4,$5)", space, actor, warehouse, action, detail); err != nil {
			failed()
			return
		}
		if tx.Commit(ctx) != nil {
			failed()
			return
		}
		if status == 204 {
			c.Status(status)
		} else {
			c.JSON(status, detail)
		}
	}
}

func respondInventory(c *gin.Context, status int, state State, grants map[string]spaceGrant) {
	if grants == nil {
		c.JSON(status, state)
		return
	}
	c.JSON(status, struct {
		State
		Grants map[string]spaceGrant `json:"grants"`
	}{state, grants})
}

func recordInventoryCommand(ctx context.Context, tx pgx.Tx, space, owner, actor, key, fingerprint string) (bool, *string, error) {
	var inserted bool
	var original *string
	var err error
	if owner == actor {
		err = tx.QueryRow(ctx, "INSERT INTO commands(account_id,id,fingerprint) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING true", owner, key, fingerprint).Scan(&inserted)
		if errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, "SELECT fingerprint FROM commands WHERE account_id=$1 AND id=$2", owner, key).Scan(&original)
		}
	} else {
		err = tx.QueryRow(ctx, "INSERT INTO member_commands VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING true", space, actor, key, fingerprint).Scan(&inserted)
		if errors.Is(err, pgx.ErrNoRows) {
			err = tx.QueryRow(ctx, "SELECT fingerprint FROM member_commands WHERE space_id=$1 AND actor_account_id=$2 AND id=$3", space, actor, key).Scan(&original)
		}
	}
	return inserted, original, err
}
