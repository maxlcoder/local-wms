package main

import (
	"slices"
	"testing"
)

func TestPlatformAuthorization(t *testing.T) {
	roles := []platformRole{
		{ID: "operator", Permissions: []string{"accounts.read", "accounts.status"}},
		{ID: "observer", Permissions: []string{"accounts.read", "spaces.read", "access.manage", "unknown.read"}},
	}
	tests := []struct {
		name      string
		super     bool
		roles     []platformRole
		want      []string
		canManage bool
	}{
		{name: "combine roles", roles: roles, want: []string{"accounts.read", "accounts.status", "spaces.read"}},
		{name: "after revocation", roles: roles[1:], want: []string{"accounts.read", "spaces.read"}},
		{name: "no assignments", want: []string{}},
		{name: "super administrator", super: true, want: platformPermissions, canManage: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			access, err := newPlatformAuthorization("operator", tt.super, tt.roles)
			if err != nil {
				t.Fatal(err)
			}
			got, err := access.effectivePermissions()
			if err != nil || !slices.Equal(got, tt.want) {
				t.Fatalf("effective permissions = %v, %v; want %v", got, err, tt.want)
			}
			canManage, err := access.allows("access.manage")
			if err != nil || canManage != tt.canManage {
				t.Fatalf("manage access = %v, %v; want %v", canManage, err, tt.canManage)
			}
		})
	}
}
