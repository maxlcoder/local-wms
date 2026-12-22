package main

import "testing"

func TestCatalogRemovesSKUWithHistory(t *testing.T) {
 state := &State{}
 run := func(command Command) {
  t.Helper()
  if err := apply(state, command); err != nil { t.Fatal(err) }
 }
 run(Command{Kind:"warehouse",Name:"门店仓",Type:"门店仓"})
 warehouse := &state.Warehouses[0]
 run(Command{Kind:"category",Name:"工装裤",Parent:"裤子"})
 run(Command{Kind:"unit",Name:"包"})
 edit := CatalogEdit{Code:"P1",Name:"工装裤",Category:"工装裤",SKUs:[]SKU{{Spec:"黑 M",Unit:"件"},{Spec:"蓝 M",Unit:"包"}}}
 run(Command{Kind:"catalog",Warehouse:warehouse.ID,Catalog:edit})
 first, second := state.Products[0], state.Products[1]
 run(Command{Kind:"receipt",Warehouse:warehouse.ID,SKU:first.ID,Qty:2})
 run(Command{Kind:"sale",Warehouse:warehouse.ID,SKU:first.ID,Qty:1})
 sale := warehouse.Events[1].ID
 edit.Original = "P1"
 edit.Previous = []string{first.ID,second.ID}
 edit.SKUs = []SKU{second,{Spec:"白 L",Unit:"件"}}
 run(Command{Kind:"catalog",Warehouse:warehouse.ID,Catalog:edit})
 if len(state.Products)!=3 || !state.Products[0].Archived || warehouse.Stock[first.ID]!=1 || len(warehouse.Events)!=2 {
  t.Fatalf("removed SKU data was changed: %+v",state)
 }
 run(Command{Kind:"return",Warehouse:warehouse.ID,SKU:first.ID,Sale:sale,Qty:1})
 if warehouse.Stock[first.ID]!=2 || len(warehouse.Events)!=3 { t.Fatal("return to archived SKU failed") }
}

func TestCatalogWithoutWarehouse(t *testing.T) {
 state := State{}
 state.initCatalog()
 edit := CatalogEdit{Code:"T1", Name:"短袖",Category:"上衣", SKUs:[]SKU{{Spec:"S",Unit:"件"},{Spec:"M",Unit:"件"}}}
 if err := state.editCatalog(nil,edit); err != nil { t.Fatal(err) }
 if len(state.Products)!=2 || len(state.Warehouses)!=0 { t.Fatal("unexpected warehouse assignment") }
 if err := apply(&state,Command{Kind:"warehouse",Name:"门店",Type:"门店仓"}); err != nil { t.Fatal(err) }
 w := &state.Warehouses[0]
 attach := Command{Kind:"attach",Warehouse:w.ID,SKU:state.Products[0].ID}
 if err := apply(&state,attach); err != nil { t.Fatal(err) }
 w.Stock[attach.SKU]=5
 if err := apply(&state,attach); err != nil { t.Fatal(err) }
 if len(w.Stock)!=1 || w.Stock[attach.SKU]!=5 { t.Fatal("incorrect SKU assignment") }
}
