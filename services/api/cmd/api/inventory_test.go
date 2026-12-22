package main

import "testing"

func TestWarehouseInventoryIsolationAndReturns(t *testing.T) {
 state := &State{}
 run := func(command Command) {
  t.Helper()
  if err := apply(state, command); err != nil { t.Fatal(err) }
 }
 run(Command{Kind:"warehouse",Name:"门店仓",Type:"门店仓"})
 run(Command{Kind:"warehouse",Name:"后备仓",Type:"后备仓"})
 first, second := &state.Warehouses[0], &state.Warehouses[1]
 run(Command{Kind:"catalog",Warehouse:first.ID,Catalog:CatalogEdit{Code:"TS001",Name:"T 恤",Category:"服装",SKUs:[]SKU{{Spec:"黑色 / M",Unit:"件"}}}})
 sku := state.Products[0].ID
 run(Command{Kind:"attach",Warehouse:second.ID,SKU:sku})
 run(Command{Kind:"receipt",Warehouse:first.ID,SKU:sku,Qty:8})
 run(Command{Kind:"receipt",Warehouse:second.ID,SKU:sku,Qty:20})
 run(Command{Kind:"sale",Warehouse:first.ID,SKU:sku,Qty:2})
 sale := first.Events[len(first.Events)-1].ID
 wrongWarehouse := Command{Kind:"return",Warehouse:second.ID,SKU:sku,Sale:sale,Qty:1}
 if apply(state,wrongWarehouse)==nil { t.Fatal("cross-warehouse return succeeded") }
 run(Command{Kind:"return",Warehouse:first.ID,SKU:sku,Sale:sale,Qty:1})
 expected := 7
 run(Command{Kind:"count",Warehouse:first.ID,SKU:sku,Qty:6,Expected:&expected})
 if first.Stock[sku]!=6 || second.Stock[sku]!=20 { t.Fatalf("unexpected stock: %d / %d",first.Stock[sku],second.Stock[sku]) }
 if apply(state,Command{Kind:"count",Warehouse:first.ID,SKU:sku,Qty:4,Expected:&expected})==nil { t.Fatal("stale stock count succeeded") }
 if apply(state,Command{Kind:"return",Warehouse:first.ID,SKU:sku,Sale:sale,Qty:2})==nil { t.Fatal("excessive return succeeded") }
}
