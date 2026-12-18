package main

import (
 "crypto/rand"
 "encoding/hex"
 "errors"
 "strings"
 "time"
)

type SKU struct {
 ID string `json:"id"`
 Code string `json:"code"`
 Name string `json:"name"`
 Category string `json:"category"`
 Spec string `json:"spec"`
 Unit string `json:"unit"`
 Barcode string `json:"barcode"`
 Threshold int `json:"threshold"`
}
type Event struct {
 ID string `json:"id"`
 Kind string `json:"kind"`
 SKU string `json:"sku"`
 Note string `json:"note"`
 Sale string `json:"sale"`
 Qty int `json:"qty"`
 Before int `json:"before"`
 After int `json:"after"`
 Returned int `json:"returned"`
 Time time.Time `json:"time"`
}
type Warehouse struct {
 ID string `json:"id"`
 Name string `json:"name"`
 Type string `json:"type"`
 Stock map[string]int `json:"stock"`
 Damaged map[string]int `json:"damaged"`
 Events []Event `json:"events"`
}
type State struct {
 Warehouses []Warehouse `json:"warehouses"`
 Products []SKU `json:"products"`
}
type Command struct {
 ID string `json:"id" binding:"required,max=80"`
 Kind string `json:"kind" binding:"required"`
 Warehouse string `json:"warehouse"`
 Product SKU `json:"product"`
 Name string `json:"name"`
 Type string `json:"type"`
 SKU string `json:"sku"`
 Sale string `json:"sale"`
 Note string `json:"note"`
 Qty int `json:"qty"`
 Damaged bool `json:"damaged"`
 Expected *int `json:"expected"`
}

func token() string {
 var data [32]byte
 if _, err := rand.Read(data[:]); err != nil { panic(err) }
 return hex.EncodeToString(data[:])
}

func apply(state *State, command Command) error {
 invalid := func(message string) error { return errors.New(message) }
 if command.Kind == "warehouse" {
  name := strings.TrimSpace(command.Name)
  if name == "" || len([]rune(name)) > 60 { return invalid("请输入有效仓库名称") }
  switch command.Type {
  case "门店仓", "后备仓", "中心仓", "其他":
  default: return invalid("请选择仓库类型")
  }
  for _, w := range state.Warehouses { if w.Name == name { return invalid("仓库名称已存在") } }
  state.Warehouses = append(state.Warehouses, Warehouse{ID:token(), Name:name, Type:command.Type, Stock:map[string]int{}, Damaged:map[string]int{}, Events:[]Event{}})
  return nil
 }
 var warehouse *Warehouse
 for i := range state.Warehouses { if state.Warehouses[i].ID == command.Warehouse { warehouse = &state.Warehouses[i]; break } }
 if warehouse == nil { return invalid("仓库不存在") }
 if command.Kind == "product" {
  product := command.Product
  product.Name, product.Code = strings.TrimSpace(product.Name), strings.TrimSpace(product.Code)
  product.Spec, product.Barcode = strings.TrimSpace(product.Spec), strings.TrimSpace(product.Barcode)
  if product.Name == "" || product.Code == "" || product.Unit == "" || product.Category == "" || product.Threshold < 0 { return invalid("请填写有效商品资料") }
  if product.Spec == "" { product.Spec = "默认规格" }
  for _, p := range state.Products {
   if (p.Code == product.Code && p.Spec == product.Spec) || (product.Barcode != "" && p.Barcode == product.Barcode) { return invalid("规格或条码已存在") }
  }
  product.ID = token()
  state.Products = append(state.Products, product)
  warehouse.Stock[product.ID] = 0
  return nil
 }
 exists := false
 for _, p := range state.Products { if p.ID == command.SKU { exists = true; break } }
 if !exists { return invalid("商品规格不存在") }
 before, attached := warehouse.Stock[command.SKU]
 if command.Kind == "attach" {
  if !attached { warehouse.Stock[command.SKU] = 0 }
  return nil
 }
 if !attached { return invalid("商品尚未加入该仓库") }
 if command.Qty < 0 || command.Qty > 100000000 || (command.Kind != "count" && command.Qty == 0) { return invalid("数量无效") }
 after := before
 switch command.Kind {
 case "receipt": after += command.Qty
 case "sale": after -= command.Qty
 case "count":
  if command.Expected == nil || *command.Expected != before { return invalid("账面库存已变化，请核对后重试") }
  after = command.Qty
 case "return":
  var sale *Event
  for i := range warehouse.Events { if warehouse.Events[i].ID == command.Sale { sale = &warehouse.Events[i]; break } }
  if sale == nil || sale.Kind != "sale" || sale.SKU != command.SKU || sale.Qty-sale.Returned < command.Qty { return invalid("销售记录无效或超过可退数量") }
  sale.Returned += command.Qty
  if command.Damaged { warehouse.Damaged[command.SKU] += command.Qty; command.Kind = "damaged_return" } else { after += command.Qty }
 default: return invalid("操作无效")
 }
 if after < 0 || after > 100000000 { return invalid("库存余额超出范围") }
 warehouse.Stock[command.SKU] = after
 warehouse.Events = append(warehouse.Events, Event{ID:token(), Kind:command.Kind, SKU:command.SKU, Qty:command.Qty, Before:before, After:after, Sale:command.Sale, Note:command.Note, Time:time.Now().UTC()})
 return nil
}

