package main

import "testing"

func TestWarehouseRolePermissions(t *testing.T) {
	tests := []struct {
		role, action string
		export, recover, allowed bool
	}{
		{role: "viewer", action: "sales"},
		{role: "viewer", action: "exports", export: true, allowed: true},
		{role: "viewer", action: "recoveries", recover: true, allowed: true},
		{role: "operator", action: "receipts", allowed: true},
		{role: "operator", action: "sales", allowed: true},
		{role: "operator", action: "returns", allowed: true},
		{role: "operator", action: "counts"},
		{role: "operator", action: "exports"},
		{role: "counter", action: "counts", allowed: true},
		{role: "counter", action: "receipts"},
		{role: "counter", action: "recoveries"},
		{role: "counter", action: "products/:product/exports", export: true},
	}
	for _, tt := range tests {
		grant := spaceGrant{Role: tt.role, CanExport: tt.export, CanRecover: tt.recover}
		if got := grant.allows(tt.action); got != tt.allowed {
			t.Errorf("%s %s with export=%v and recover=%v: got %v, want %v", tt.role, tt.action, tt.export, tt.recover, got, tt.allowed)
		}
	}
}

func TestMemberInventoryProjection(t *testing.T) {
	state := State{
		Warehouses: []Warehouse{
			{ID: "allowed", SKUs: map[string]SKU{"sku": {ID: "sku", Category: "leaf", Unit: "piece"}}},
			{ID: "private", SKUs: map[string]SKU{"secret": {ID: "secret", Category: "private", Unit: "box"}}},
		},
		Products: []SKU{{ID: "catalog-only"}},
		Categories: []Category{{Name: "root"}, {Name: "branch", Parent: "root"}, {Name: "leaf", Parent: "branch"}, {Name: "private"}},
		Units: []string{"piece", "box"},
	}
	visible := visibleState(state, map[string]spaceGrant{"allowed": {Role: "viewer"}})
	if len(visible.Warehouses) != 1 || visible.Warehouses[0].ID != "allowed" || len(visible.Products) != 0 {
		t.Fatalf("unexpected visible inventory: %+v", visible)
	}
	if len(visible.Categories) != 3 || len(visible.Units) != 1 || visible.Units[0] != "piece" {
		t.Fatalf("unexpected shared catalog options: %+v, %+v", visible.Categories, visible.Units)
	}
	empty := visibleState(state, map[string]spaceGrant{})
	if len(empty.Warehouses)+len(empty.Products)+len(empty.Categories)+len(empty.Units) != 0 {
		t.Fatalf("member with no grants received inventory: %+v", empty)
	}
}
