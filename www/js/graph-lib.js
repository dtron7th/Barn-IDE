/* Barn IDE — Code Graph "Add block" library (the Shift+A menu).
   Blocks for each language, grouped like Unreal's context menu. \t is one indent step; the graph
   indents each block to where it is inserted. The menu also lists References: the functions,
   classes and variables found in the open file. */
const GraphLib = (() => {
  const C_FLOW = (cm, ret = 'return result;') => ({
    'Flow Control': [['Branch (if)', 'if (condition) {\n\t\n}'], ['Branch with Else', 'if (condition) {\n\t\n} else {\n\t\n}'], ['Else If', 'else if (condition) {\n\t\n}'],
      ['Switch', 'switch (value) {\n\tcase 1:\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}'], ['For Loop', 'for (int i = 0; i < count; i++) {\n\t\n}'], ['While Loop', 'while (condition) {\n\t\n}'],
      ['Do While Loop', 'do {\n\t\n} while (condition);'], ['Break', 'break;'], ['Continue', 'continue;'], ['Return', ret]],
    Comments: [['Comment', cm + ' Note'], ['Section header', cm + ' ===== Section =====']]
  });
  const merge = (...parts) => { const o = {}; for (const p of parts) for (const [k, v] of Object.entries(p)) o[k] = [...(o[k] || []), ...v]; return o; };

  const L = {};
  L.js = {
    'Flow Control': [['Branch (if)', 'if (condition) {\n\t\n}'], ['Branch with Else', 'if (condition) {\n\t\n} else {\n\t\n}'], ['Else If', 'else if (condition) {\n\t\n}'],
      ['Switch', "switch (value) {\n\tcase 'a':\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}"], ['Ternary', 'const result = condition ? a : b;'], ['Try / Catch', 'try {\n\t\n} catch (err) {\n\tconsole.error(err);\n}'],
      ['Return', 'return result;'], ['Throw Error', "throw new Error('Something went wrong');"]],
    Loops: [['For Loop', 'for (let i = 0; i < items.length; i++) {\n\t\n}'], ['For Each (of)', 'for (const item of items) {\n\t\n}'], ['For In (keys)', 'for (const key in object) {\n\t\n}'],
      ['While Loop', 'while (condition) {\n\t\n}'], ['Array forEach', 'items.forEach(item => {\n\t\n});'], ['Break', 'break;'], ['Continue', 'continue;']],
    Functions: [['Function', 'function myFunction(param) {\n\t\n}'], ['Arrow Function', 'const myFunction = (param) => {\n\t\n};'], ['Async Function', 'async function load() {\n\tconst res = await fetch(url);\n\treturn res.json();\n}'],
      ['Call Function', 'myFunction(value);'], ['Await', 'const data = await promise;'], ['Set Timeout', 'setTimeout(() => {\n\t\n}, 1000);'], ['Set Interval', 'const timer = setInterval(() => {\n\t\n}, 1000);']],
    Variables: [['Make Constant', 'const name = value;'], ['Make Variable (let)', 'let name = value;'], ['Set Variable', 'name = value;'], ['Increment', 'count++;'], ['Destructure Object', 'const { a, b } = object;'], ['Template String', 'const text = `Hello ${name}`;']],
    Classes: [['Class', 'class MyClass {\n\tconstructor(value) {\n\t\tthis.value = value;\n\t}\n\n\tmethod() {\n\t\t\n\t}\n}'], ['Subclass', 'class Child extends Parent {\n\tconstructor() {\n\t\tsuper();\n\t}\n}'], ['New Instance', 'const obj = new MyClass(value);']],
    'Arrays & Objects': [['Make Array', 'const list = [];'], ['Push to Array', 'list.push(item);'], ['Map Array', 'const result = list.map(item => item);'], ['Filter Array', 'const result = list.filter(item => item);'],
      ['Find in Array', 'const found = list.find(item => item.id === id);'], ['Reduce', 'const total = list.reduce((sum, n) => sum + n, 0);'], ['Sort', 'list.sort((a, b) => a - b);'], ['Make Object', 'const obj = { key: value };'], ['Make Map', 'const map = new Map();'], ['Make Set', 'const set = new Set();'], ['JSON Parse', 'const data = JSON.parse(text);'], ['JSON Stringify', 'const text = JSON.stringify(data);']],
    'Page (DOM)': [['Get Element by ID', "const el = document.getElementById('id');"], ['Query Selector', "const el = document.querySelector('.class');"], ['Query All', "const els = document.querySelectorAll('.class');"],
      ['On Click', "el.addEventListener('click', (e) => {\n\t\n});"], ['On Page Loaded', "document.addEventListener('DOMContentLoaded', () => {\n\t\n});"], ['Set Text', "el.textContent = 'text';"], ['Set HTML', "el.innerHTML = '<b>html</b>';"],
      ['Add Class', "el.classList.add('active');"], ['Toggle Class', "el.classList.toggle('active');"], ['Set Style', "el.style.color = 'red';"], ['Create Element', "const div = document.createElement('div');\nparent.appendChild(div);"], ['Fetch JSON', "fetch(url)\n\t.then(r => r.json())\n\t.then(data => {\n\t\t\n\t});"], ['Local Storage Save', "localStorage.setItem('key', JSON.stringify(value));"], ['Local Storage Load', "const value = JSON.parse(localStorage.getItem('key'));"]],
    Math: [['Random Number', 'const n = Math.random();'], ['Random Integer', 'const n = Math.floor(Math.random() * max);'], ['Round', 'const n = Math.round(value);'], ['Clamp', 'const n = Math.min(max, Math.max(min, value));']],
    Output: [['Print (console.log)', "console.log('value', value);"], ['Warning', "console.warn('warning');"], ['Error', "console.error('error');"], ['Alert', "alert('Hello');"]],
    Modules: [['Import', "import { name } from './module.js';"], ['Import Default', "import name from './module.js';"], ['Export Function', 'export function name() {\n\t\n}'], ['Export Default', 'export default name;']],
    Comments: [['Comment', '// Note'], ['TODO', '// TODO: '], ['Doc Comment', '/**\n * Describe this\n */']]
  };
  L.py = {
    'Flow Control': [['Branch (if)', 'if condition:\n\tpass'], ['Branch with Else', 'if condition:\n\tpass\nelse:\n\tpass'], ['Elif', 'elif condition:\n\tpass'], ['Match', 'match value:\n\tcase 1:\n\t\tpass\n\tcase _:\n\t\tpass'],
      ['Try / Except', 'try:\n\tpass\nexcept Exception as e:\n\tprint(e)'], ['With (open file)', "with open('file.txt') as f:\n\ttext = f.read()"], ['Return', 'return result'], ['Raise', "raise ValueError('bad value')"], ['Pass', 'pass']],
    Loops: [['For Each', 'for item in items:\n\tpass'], ['For Range', 'for i in range(10):\n\tpass'], ['For Enumerate', 'for i, item in enumerate(items):\n\tpass'], ['For Dict Items', 'for key, value in data.items():\n\tpass'], ['While Loop', 'while condition:\n\tpass'], ['Break', 'break'], ['Continue', 'continue']],
    Functions: [['Function', 'def my_function(param):\n\tpass'], ['Function with Return', 'def add(a, b):\n\treturn a + b'], ['Async Function', 'async def load():\n\tpass'], ['Lambda', 'square = lambda x: x * x'], ['Call Function', 'my_function(value)'], ['Main Guard', "if __name__ == '__main__':\n\tmain()"]],
    Variables: [['Set Variable', 'name = value'], ['Increment', 'count += 1'], ['F-String', "text = f'Hello {name}'"], ['Input', "answer = input('Question? ')"], ['Convert to Int', 'n = int(text)']],
    Classes: [['Class', 'class MyClass:\n\tdef __init__(self, value):\n\t\tself.value = value\n\n\tdef method(self):\n\t\tpass'], ['Subclass', 'class Child(Parent):\n\tdef __init__(self):\n\t\tsuper().__init__()'], ['Dataclass', 'from dataclasses import dataclass\n\n@dataclass\nclass Point:\n\tx: float\n\ty: float'], ['New Instance', 'obj = MyClass(value)']],
    Collections: [['Make List', 'items = []'], ['Append', 'items.append(item)'], ['List Comprehension', 'result = [x for x in items if x]'], ['Make Dict', "data = {'key': 'value'}"], ['Dict Get', "value = data.get('key', default)"], ['Make Set', 'seen = set()'], ['Sort', 'items.sort()'], ['Length', 'n = len(items)']],
    Files: [['Read File', "with open('file.txt') as f:\n\ttext = f.read()"], ['Write File', "with open('file.txt', 'w') as f:\n\tf.write(text)"], ['Read JSON', "import json\nwith open('data.json') as f:\n\tdata = json.load(f)"]],
    Output: [['Print', 'print(value)'], ['Print F-String', "print(f'value = {value}')"]],
    Modules: [['Import', 'import os'], ['From Import', 'from module import name']],
    Comments: [['Comment', '# Note'], ['TODO', '# TODO: '], ['Docstring', '"""Describe this."""']]
  };
  L.c = merge(C_FLOW('//', 'return 0;'), {
    Functions: [['Function', 'void my_function(int value) {\n\t\n}'], ['Function with Return', 'int add(int a, int b) {\n\treturn a + b;\n}'], ['Main', 'int main(void) {\n\t\n\treturn 0;\n}'], ['Call Function', 'my_function(value);']],
    Variables: [['Make int', 'int count = 0;'], ['Make float', 'float value = 0.0f;'], ['Make char array', 'char name[64];'], ['Make Pointer', 'int *ptr = &value;'], ['Set Variable', 'count = value;'], ['Increment', 'count++;'], ['Constant', '#define MAX 100']],
    Types: [['Struct', 'typedef struct {\n\tint x;\n\tint y;\n} Point;'], ['Enum', 'typedef enum {\n\tRED,\n\tGREEN\n} Color;'], ['Array', 'int values[10] = {0};']],
    Memory: [['Malloc', 'int *data = malloc(n * sizeof(int));'], ['Free', 'free(data);']],
    Output: [['Printf', 'printf("%d\\n", value);'], ['Scanf', 'scanf("%d", &value);']],
    Includes: [['Include stdio', '#include <stdio.h>'], ['Include stdlib', '#include <stdlib.h>'], ['Include string', '#include <string.h>'], ['Include header', '#include "header.h"']]
  });
  L.cpp = merge(C_FLOW('//', 'return 0;'), {
    Loops: [['Range For', 'for (const auto& item : items) {\n\t\n}']],
    Functions: [['Function', 'void myFunction(int value) {\n\t\n}'], ['Function with Return', 'int add(int a, int b) {\n\treturn a + b;\n}'], ['Main', 'int main() {\n\t\n\treturn 0;\n}'], ['Lambda', 'auto fn = [&](int x) {\n\treturn x * 2;\n};'], ['Call Function', 'myFunction(value);']],
    Variables: [['Make auto', 'auto value = 0;'], ['Make int', 'int count = 0;'], ['Make std::string', 'std::string name = "text";'], ['Set Variable', 'count = value;'], ['Constant', 'constexpr int MAX = 100;']],
    Classes: [['Class', 'class MyClass {\npublic:\n\tMyClass();\n\tvoid method();\nprivate:\n\tint value = 0;\n};'], ['Struct', 'struct Point {\n\tfloat x = 0;\n\tfloat y = 0;\n};'], ['Enum Class', 'enum class Color {\n\tRed,\n\tGreen\n};'], ['Method Definition', 'void MyClass::method() {\n\t\n}'], ['New (unique_ptr)', 'auto obj = std::make_unique<MyClass>();']],
    Containers: [['Vector', 'std::vector<int> items;'], ['Push Back', 'items.push_back(value);'], ['Map', 'std::map<std::string, int> counts;'], ['Unordered Map', 'std::unordered_map<std::string, int> lookup;'], ['Sort', 'std::sort(items.begin(), items.end());']],
    Output: [['Print (cout)', 'std::cout << value << std::endl;'], ['Read (cin)', 'std::cin >> value;']],
    Includes: [['Include iostream', '#include <iostream>'], ['Include vector', '#include <vector>'], ['Include string', '#include <string>'], ['Include header', '#include "MyClass.h"'], ['Using namespace std', 'using namespace std;']],
    Exceptions: [['Try / Catch', 'try {\n\t\n} catch (const std::exception& e) {\n\tstd::cerr << e.what() << std::endl;\n}']]
  });
  L.cs = merge(C_FLOW('//'), {
    Loops: [['Foreach', 'foreach (var item in items)\n{\n\t\n}']],
    Functions: [['Method', 'public void MyMethod(int value)\n{\n\t\n}'], ['Method with Return', 'public int Add(int a, int b)\n{\n\treturn a + b;\n}'], ['Async Method', 'public async Task LoadAsync()\n{\n\tawait Task.Delay(100);\n}'], ['Lambda', 'Func<int, int> square = x => x * x;'], ['Call Method', 'MyMethod(value);']],
    Variables: [['Make var', 'var value = 0;'], ['Make int', 'int count = 0;'], ['Make string', 'string name = "text";'], ['Property', 'public int Value { get; set; }'], ['Set Variable', 'count = value;']],
    Classes: [['Class', 'public class MyClass\n{\n\tpublic MyClass()\n\t{\n\t}\n}'], ['Interface', 'public interface IMyInterface\n{\n\tvoid Method();\n}'], ['Enum', 'public enum State\n{\n\tIdle,\n\tRunning\n}'], ['Struct', 'public struct Point\n{\n\tpublic float X;\n\tpublic float Y;\n}'], ['New Instance', 'var obj = new MyClass();']],
    Unity: [['MonoBehaviour', 'public class MyScript : MonoBehaviour\n{\n\tvoid Start()\n\t{\n\t}\n\n\tvoid Update()\n\t{\n\t}\n}'], ['Start', 'void Start()\n{\n\t\n}'], ['Update', 'void Update()\n{\n\t\n}'], ['Serialized Field', '[SerializeField] private float speed = 5f;'], ['Get Component', 'var rb = GetComponent<Rigidbody>();'], ['Debug Log', 'Debug.Log("value: " + value);'], ['Move Transform', 'transform.Translate(Vector3.forward * speed * Time.deltaTime);']],
    Collections: [['List', 'var items = new List<int>();'], ['Add to List', 'items.Add(value);'], ['Dictionary', 'var map = new Dictionary<string, int>();'], ['LINQ Where', 'var result = items.Where(x => x > 0).ToList();']],
    Output: [['Console WriteLine', 'Console.WriteLine(value);']],
    Usings: [['Using System', 'using System;'], ['Using Collections', 'using System.Collections.Generic;'], ['Using Linq', 'using System.Linq;'], ['Using UnityEngine', 'using UnityEngine;']],
    Exceptions: [['Try / Catch', 'try\n{\n\t\n}\ncatch (Exception e)\n{\n\tConsole.WriteLine(e.Message);\n}']]
  });
  L.java = merge(C_FLOW('//'), {
    Loops: [['For Each', 'for (String item : items) {\n\t\n}']],
    Functions: [['Method', 'public void myMethod(int value) {\n\t\n}'], ['Method with Return', 'public int add(int a, int b) {\n\treturn a + b;\n}'], ['Main', 'public static void main(String[] args) {\n\t\n}'], ['Lambda', 'Runnable task = () -> {\n\t\n};'], ['Call Method', 'myMethod(value);']],
    Variables: [['Make int', 'int count = 0;'], ['Make String', 'String name = "text";'], ['Make var', 'var value = 0;'], ['Constant', 'private static final int MAX = 100;'], ['Set Variable', 'count = value;']],
    Classes: [['Class', 'public class MyClass {\n\tpublic MyClass() {\n\t}\n}'], ['Interface', 'public interface MyInterface {\n\tvoid method();\n}'], ['Enum', 'public enum State {\n\tIDLE,\n\tRUNNING\n}'], ['Record', 'public record Point(int x, int y) {}'], ['New Instance', 'MyClass obj = new MyClass();']],
    Collections: [['ArrayList', 'List<String> items = new ArrayList<>();'], ['Add', 'items.add(value);'], ['HashMap', 'Map<String, Integer> map = new HashMap<>();'], ['Stream Filter', 'List<String> result = items.stream().filter(s -> !s.isEmpty()).toList();']],
    Output: [['Print', 'System.out.println(value);']],
    Imports: [['Import util', 'import java.util.*;'], ['Import class', 'import java.util.List;']],
    Exceptions: [['Try / Catch', 'try {\n\t\n} catch (Exception e) {\n\te.printStackTrace();\n}']]
  });
  L.kt = {
    'Flow Control': [['If', 'if (condition) {\n\t\n}'], ['If / Else', 'if (condition) {\n\t\n} else {\n\t\n}'], ['When', 'when (value) {\n\t1 -> {}\n\telse -> {}\n}'], ['Return', 'return result'], ['Try / Catch', 'try {\n\t\n} catch (e: Exception) {\n\tprintln(e)\n}']],
    Loops: [['For Each', 'for (item in items) {\n\t\n}'], ['For Range', 'for (i in 0 until count) {\n\t\n}'], ['While', 'while (condition) {\n\t\n}'], ['forEach', 'items.forEach { item ->\n\t\n}']],
    Functions: [['Function', 'fun myFunction(value: Int) {\n\t\n}'], ['Function with Return', 'fun add(a: Int, b: Int): Int {\n\treturn a + b\n}'], ['Expression Function', 'fun square(x: Int) = x * x'], ['Lambda', 'val square = { x: Int -> x * x }'], ['Call Function', 'myFunction(value)']],
    Variables: [['val', 'val name = value'], ['var', 'var count = 0'], ['Set Variable', 'count = value']],
    Classes: [['Class', 'class MyClass(val value: Int) {\n\tfun method() {\n\t}\n}'], ['Data Class', 'data class Point(val x: Int, val y: Int)'], ['Object', 'object Singleton {\n\t\n}'], ['Enum', 'enum class State { IDLE, RUNNING }']],
    Collections: [['List', 'val items = listOf(1, 2, 3)'], ['Mutable List', 'val items = mutableListOf<Int>()'], ['Map', 'val map = mapOf("a" to 1)'], ['Filter', 'val result = items.filter { it > 0 }']],
    Output: [['Print', 'println(value)']], Comments: [['Comment', '// Note']]
  };
  L.swift = {
    'Flow Control': [['If', 'if condition {\n\t\n}'], ['If / Else', 'if condition {\n\t\n} else {\n\t\n}'], ['Guard', 'guard let value = optional else { return }'], ['Switch', 'switch value {\ncase 1:\n\tbreak\ndefault:\n\tbreak\n}'], ['Return', 'return result']],
    Loops: [['For In', 'for item in items {\n\t\n}'], ['For Range', 'for i in 0..<count {\n\t\n}'], ['While', 'while condition {\n\t\n}']],
    Functions: [['Function', 'func myFunction(value: Int) {\n\t\n}'], ['Function with Return', 'func add(_ a: Int, _ b: Int) -> Int {\n\treturn a + b\n}'], ['Closure', 'let square = { (x: Int) -> Int in x * x }'], ['Call', 'myFunction(value: 1)']],
    Variables: [['let', 'let name = value'], ['var', 'var count = 0']],
    Types: [['Struct', 'struct Point {\n\tvar x: Double\n\tvar y: Double\n}'], ['Class', 'class MyClass {\n\tinit() {\n\t}\n}'], ['Enum', 'enum State {\n\tcase idle, running\n}'], ['Protocol', 'protocol Drawable {\n\tfunc draw()\n}'], ['SwiftUI View', 'struct ContentView: View {\n\tvar body: some View {\n\t\tText("Hello")\n\t}\n}']],
    Output: [['Print', 'print(value)']], Comments: [['Comment', '// Note']]
  };
  L.go = {
    'Flow Control': [['If', 'if condition {\n\t\n}'], ['If Error', 'if err != nil {\n\treturn err\n}'], ['If / Else', 'if condition {\n\t\n} else {\n\t\n}'], ['Switch', 'switch value {\ncase 1:\ndefault:\n}'], ['Return', 'return result'], ['Defer', 'defer f.Close()']],
    Loops: [['For', 'for i := 0; i < n; i++ {\n\t\n}'], ['For Range', 'for i, item := range items {\n\t\n}'], ['For (while)', 'for condition {\n\t\n}']],
    Functions: [['Function', 'func myFunction(value int) {\n\t\n}'], ['Function with Error', 'func load(path string) (string, error) {\n\treturn "", nil\n}'], ['Method', 'func (s *Server) Start() error {\n\treturn nil\n}'], ['Main', 'func main() {\n\t\n}'], ['Goroutine', 'go func() {\n\t\n}()'], ['Call', 'myFunction(value)']],
    Variables: [['Short Declare', 'name := value'], ['Var', 'var count int'], ['Const', 'const Max = 100']],
    Types: [['Struct', 'type Point struct {\n\tX int\n\tY int\n}'], ['Interface', 'type Shape interface {\n\tArea() float64\n}'], ['Slice', 'items := []string{}'], ['Map', 'm := map[string]int{}'], ['Append', 'items = append(items, value)'], ['Channel', 'ch := make(chan int)']],
    Output: [['Println', 'fmt.Println(value)'], ['Printf', 'fmt.Printf("%v\\n", value)']], Imports: [['Import', 'import "fmt"']], Comments: [['Comment', '// Note']]
  };
  L.rs = {
    'Flow Control': [['If', 'if condition {\n\t\n}'], ['If / Else', 'if condition {\n\t\n} else {\n\t\n}'], ['Match', 'match value {\n\tSome(v) => {}\n\tNone => {}\n}'], ['If Let', 'if let Some(v) = option {\n\t\n}'], ['Return', 'return result;']],
    Loops: [['For', 'for item in items.iter() {\n\t\n}'], ['For Range', 'for i in 0..n {\n\t\n}'], ['While', 'while condition {\n\t\n}'], ['Loop', 'loop {\n\tbreak;\n}']],
    Functions: [['Function', 'fn my_function(value: i32) {\n\t\n}'], ['Function with Return', 'fn add(a: i32, b: i32) -> i32 {\n\ta + b\n}'], ['Main', 'fn main() {\n\t\n}'], ['Closure', 'let square = |x: i32| x * x;'], ['Call', 'my_function(value);']],
    Variables: [['let', 'let name = value;'], ['let mut', 'let mut count = 0;'], ['const', 'const MAX: u32 = 100;']],
    Types: [['Struct', 'struct Point {\n\tx: f64,\n\ty: f64,\n}'], ['Impl', 'impl Point {\n\tfn new(x: f64, y: f64) -> Self {\n\t\tSelf { x, y }\n\t}\n}'], ['Enum', 'enum State {\n\tIdle,\n\tRunning,\n}'], ['Trait', 'trait Shape {\n\tfn area(&self) -> f64;\n}'], ['Vec', 'let mut items: Vec<i32> = Vec::new();'], ['HashMap', 'let mut map = HashMap::new();']],
    Output: [['println!', 'println!("{}", value);'], ['Debug print', 'println!("{:?}", value);']], Modules: [['use', 'use std::collections::HashMap;']], Comments: [['Comment', '// Note']]
  };
  L.php = {
    'Flow Control': [['If', 'if ($condition) {\n\t\n}'], ['If / Else', 'if ($condition) {\n\t\n} else {\n\t\n}'], ['Switch', 'switch ($value) {\n\tcase 1:\n\t\tbreak;\n}'], ['Return', 'return $result;'], ['Try / Catch', 'try {\n\t\n} catch (Exception $e) {\n\techo $e->getMessage();\n}']],
    Loops: [['Foreach', 'foreach ($items as $item) {\n\t\n}'], ['Foreach Key Value', 'foreach ($items as $key => $value) {\n\t\n}'], ['For', 'for ($i = 0; $i < $n; $i++) {\n\t\n}'], ['While', 'while ($condition) {\n\t\n}']],
    Functions: [['Function', 'function myFunction($value) {\n\t\n}'], ['Arrow Function', '$square = fn($x) => $x * $x;'], ['Call', 'myFunction($value);']],
    Variables: [['Set Variable', '$name = $value;'], ['Array', '$items = [];'], ['Assoc Array', "$data = ['key' => 'value'];"], ['Push', '$items[] = $value;']],
    Classes: [['Class', 'class MyClass {\n\tpublic function __construct() {\n\t}\n}'], ['New', '$obj = new MyClass();']],
    Output: [['Echo', 'echo $value;'], ['Print_r', 'print_r($data);']], Comments: [['Comment', '// Note']]
  };
  L.rb = {
    'Flow Control': [['If', 'if condition\n\t\nend'], ['If / Else', 'if condition\n\t\nelse\n\t\nend'], ['Unless', 'unless condition\n\t\nend'], ['Case', 'case value\nwhen 1\n\t\nelse\n\t\nend'], ['Begin / Rescue', 'begin\n\t\nrescue => e\n\tputs e.message\nend'], ['Return', 'return result']],
    Loops: [['Each', 'items.each do |item|\n\t\nend'], ['Times', '3.times do |i|\n\t\nend'], ['While', 'while condition\n\t\nend']],
    Functions: [['Method', 'def my_method(value)\n\t\nend'], ['Call', 'my_method(value)']],
    Classes: [['Class', 'class MyClass\n\tdef initialize(value)\n\t\t@value = value\n\tend\nend'], ['Module', 'module MyModule\nend'], ['New', 'obj = MyClass.new(value)']],
    Variables: [['Set Variable', 'name = value'], ['Array', 'items = []'], ['Hash', "data = { key: 'value' }"]],
    Output: [['Puts', 'puts value']], Comments: [['Comment', '# Note']]
  };
  L.lua = {
    'Flow Control': [['If', 'if condition then\n\t\nend'], ['If / Else', 'if condition then\n\t\nelse\n\t\nend'], ['Return', 'return result']],
    Loops: [['For', 'for i = 1, 10 do\n\t\nend'], ['For Pairs', 'for key, value in pairs(t) do\n\t\nend'], ['For ipairs', 'for i, v in ipairs(list) do\n\t\nend'], ['While', 'while condition do\n\t\nend']],
    Functions: [['Function', 'function myFunction(value)\n\t\nend'], ['Local Function', 'local function helper(value)\n\t\nend'], ['Call', 'myFunction(value)']],
    Variables: [['Local', 'local name = value'], ['Table', 'local t = {}'], ['Insert', 'table.insert(t, value)']],
    Output: [['Print', 'print(value)']], Comments: [['Comment', '-- Note']]
  };
  L.sh = {
    'Flow Control': [['If', 'if [ condition ]; then\n\t\nfi'], ['If / Else', 'if [ condition ]; then\n\t\nelse\n\t\nfi'], ['Case', 'case "$1" in\n\tstart)\n\t\t;;\n\t*)\n\t\t;;\nesac'], ['Exit', 'exit 0']],
    Loops: [['For', 'for f in *.txt; do\n\t\ndone'], ['While', 'while [ condition ]; do\n\t\ndone']],
    Functions: [['Function', 'my_function() {\n\t\n}'], ['Call', 'my_function arg']],
    Variables: [['Set Variable', 'NAME="value"'], ['Command Output', 'NOW=$(date)']],
    Output: [['Echo', 'echo "$NAME"']], Comments: [['Comment', '# Note'], ['Shebang', '#!/usr/bin/env bash']]
  };
  L.dart = {
    'Flow Control': [['If', 'if (condition) {\n\t\n}'], ['If / Else', 'if (condition) {\n\t\n} else {\n\t\n}'], ['Return', 'return result;']],
    Loops: [['For In', 'for (final item in items) {\n\t\n}'], ['For', 'for (var i = 0; i < n; i++) {\n\t\n}']],
    Functions: [['Function', 'void myFunction(int value) {\n\t\n}'], ['Async', 'Future<void> load() async {\n\t\n}'], ['Call', 'myFunction(value);']],
    Variables: [['final', 'final name = value;'], ['var', 'var count = 0;']],
    Classes: [['Class', 'class MyClass {\n\tMyClass(this.value);\n\tfinal int value;\n}'], ['Stateless Widget', 'class MyWidget extends StatelessWidget {\n\tconst MyWidget({super.key});\n\n\t@override\n\tWidget build(BuildContext context) {\n\t\treturn const Text(\'Hello\');\n\t}\n}']],
    Output: [['Print', 'print(value);']], Comments: [['Comment', '// Note']]
  };
  L.sql = {
    Queries: [['Select', 'SELECT * FROM table_name WHERE id = 1;'], ['Select Columns', 'SELECT id, name FROM table_name ORDER BY name;'], ['Join', 'SELECT a.*, b.name FROM a JOIN b ON b.id = a.b_id;'], ['Group By', 'SELECT category, COUNT(*) FROM items GROUP BY category;']],
    Changes: [['Insert', "INSERT INTO table_name (name) VALUES ('value');"], ['Update', "UPDATE table_name SET name = 'value' WHERE id = 1;"], ['Delete', 'DELETE FROM table_name WHERE id = 1;']],
    Tables: [['Create Table', 'CREATE TABLE table_name (\n\tid INTEGER PRIMARY KEY,\n\tname TEXT NOT NULL\n);'], ['Add Column', 'ALTER TABLE table_name ADD COLUMN age INTEGER;'], ['Create Index', 'CREATE INDEX idx_name ON table_name (name);'], ['Drop Table', 'DROP TABLE table_name;']],
    Comments: [['Comment', '-- Note']]
  };
  const tag = (t, inner = '') => `<${t}>${inner}</${t}>`;
  L.html = {
    Structure: [['div', '<div>\n\t\n</div>'], ['section', '<section>\n\t\n</section>'], ['header', '<header>\n\t\n</header>'], ['nav', '<nav>\n\t<a href="#">Home</a>\n</nav>'], ['main', '<main>\n\t\n</main>'], ['article', '<article>\n\t\n</article>'], ['aside', '<aside>\n\t\n</aside>'], ['footer', '<footer>\n\t\n</footer>']],
    Text: [['Heading 1', tag('h1', 'Heading')], ['Heading 2', tag('h2', 'Heading')], ['Heading 3', tag('h3', 'Heading')], ['Paragraph', tag('p', 'Text')], ['span', tag('span', 'text')], ['Link', '<a href="https://">Link</a>'], ['Bold', tag('strong', 'bold')], ['Italic', tag('em', 'italic')], ['Line Break', '<br>'], ['Code', tag('code', 'code')], ['Quote', tag('blockquote', 'Quote')]],
    Lists: [['Bullet List', '<ul>\n\t<li>Item</li>\n\t<li>Item</li>\n</ul>'], ['Numbered List', '<ol>\n\t<li>Item</li>\n\t<li>Item</li>\n</ol>'], ['List Item', tag('li', 'Item')], ['Table', '<table>\n\t<tr>\n\t\t<th>Name</th>\n\t\t<th>Value</th>\n\t</tr>\n\t<tr>\n\t\t<td>A</td>\n\t\t<td>1</td>\n\t</tr>\n</table>']],
    Media: [['Image', '<img src="image.png" alt="">'], ['Video', '<video src="video.mp4" controls></video>'], ['Audio', '<audio src="sound.mp3" controls></audio>'], ['Canvas', '<canvas id="canvas" width="300" height="150"></canvas>'], ['SVG', '<svg width="100" height="100">\n\t<circle cx="50" cy="50" r="40"></circle>\n</svg>'], ['iframe', '<iframe src="https://" title=""></iframe>']],
    Forms: [['Form', '<form>\n\t\n</form>'], ['Text Input', '<input type="text" name="name" placeholder="Name">'], ['Email Input', '<input type="email" name="email">'], ['Checkbox', '<label><input type="checkbox"> Option</label>'], ['Button', '<button type="button">Click</button>'], ['Select', '<select>\n\t<option>One</option>\n\t<option>Two</option>\n</select>'], ['Textarea', '<textarea rows="4"></textarea>'], ['Label', '<label for="id">Label</label>']],
    Head: [['Title', '<title>Page</title>'], ['Stylesheet', '<link rel="stylesheet" href="css/style.css">'], ['Script', '<script src="js/main.js"></script>'], ['Inline Script', '<script>\n\t\n</script>'], ['Inline Style', '<style>\n\t\n</style>'], ['Meta Viewport', '<meta name="viewport" content="width=device-width, initial-scale=1">'], ['Meta Charset', '<meta charset="utf-8">']],
    Comments: [['Comment', '<!-- Note -->']]
  };
  const P = (name, v) => [name, `${name}: ${v};`];
  L.css = {
    Selectors: [['Class Rule', '.name {\n\t\n}'], ['ID Rule', '#name {\n\t\n}'], ['Element Rule', 'div {\n\t\n}'], ['Hover', '.name:hover {\n\t\n}'], ['Variables (:root)', ':root {\n\t--accent: #3b82f6;\n}'], ['Media Query', '@media (max-width: 600px) {\n\t\n}'], ['Keyframes', '@keyframes fade {\n\tfrom { opacity: 0; }\n\tto { opacity: 1; }\n}'], ['Font Face', "@font-face {\n\tfont-family: 'MyFont';\n\tsrc: url('font.woff2');\n}"], ['Import', "@import url('other.css');"]],
    Layout: [P('display', 'flex'), P('display', 'grid'), P('display', 'none'), P('position', 'relative'), P('position', 'absolute'), P('top', '0'), P('left', '0'), P('z-index', '1'), P('overflow', 'hidden')],
    Flexbox: [P('flex-direction', 'column'), P('justify-content', 'center'), P('align-items', 'center'), P('gap', '8px'), P('flex', '1'), P('flex-wrap', 'wrap')],
    Grid: [P('grid-template-columns', 'repeat(3, 1fr)'), P('grid-template-rows', 'auto'), P('grid-column', 'span 2'), P('place-items', 'center')],
    Box: [P('width', '100%'), P('height', 'auto'), P('max-width', '960px'), P('margin', '0 auto'), P('padding', '16px'), P('border', '1px solid #ccc'), P('border-radius', '8px'), P('box-sizing', 'border-box')],
    Text: [P('color', '#222'), P('font-size', '16px'), P('font-family', 'system-ui, sans-serif'), P('font-weight', '600'), P('line-height', '1.5'), P('text-align', 'center'), P('text-decoration', 'none'), P('letter-spacing', '0.02em')],
    Background: [P('background', '#fff'), P('background-color', '#f5f5f5'), P('background-image', "url('image.png')"), P('background-size', 'cover'), P('background', 'linear-gradient(135deg, #3b82f6, #9333ea)')],
    Effects: [P('box-shadow', '0 4px 12px rgba(0,0,0,.15)'), P('opacity', '0.8'), P('transform', 'translateY(-2px)'), P('transition', 'all .2s ease'), P('animation', 'fade .3s ease'), P('filter', 'blur(4px)'), P('cursor', 'pointer')],
    Comments: [['Comment', '/* Note */']]
  };
  L.gen = { Comments: [['Comment (//)', '// Note'], ['Comment (#)', '# Note']] };

  const KEY = { javascript: 'js', typescript: 'js', python: 'py', c: 'c', cpp: 'cpp', 'objective-c': 'c', csharp: 'cs', java: 'java', kotlin: 'kt', swift: 'swift', go: 'go', rust: 'rs', php: 'php',
    ruby: 'rb', lua: 'lua', shell: 'sh', dart: 'dart', sql: 'sql', html: 'html', xml: 'html', svg: 'html', vue: 'html', svelte: 'html', css: 'css', scss: 'css', less: 'css' };
  /* blocks that go inside the selected block rather than after it */
  const INSIDE = { css: c => c !== 'Selectors' && c !== 'Comments', html: () => true };
  function forLang(lang) { const k = KEY[lang] || 'gen'; return { key: k, cats: L[k], inside: INSIDE[k] || (() => false) }; }

  /* References: things defined in this file */
  function references(nodes, lang) {
    const k = KEY[lang] || 'gen', out = [], seen = new Set();
    const call = name => k === 'py' || k === 'rb' || k === 'lua' || k === 'kt' || k === 'swift' || k === 'go' || k === 'sh' ? `${name}()` : `${name}();`;
    const walk = list => list.forEach(n => {
      const nm = (n.title || '').replace(/^(Function|Class|Struct|Interface|Enum|Make|SET)\s+/, '').trim();
      if (n.kind === 'function' && nm && !seen.has('f' + nm)) { seen.add('f' + nm); out.push(['Call ' + nm, k === 'sh' ? nm : call(nm.replace(/\s.*$/, '')), 'symbol-method']); }
      if (n.kind === 'class' && nm && !seen.has('c' + nm)) { seen.add('c' + nm); out.push([`New ${nm}`, k === 'py' ? `obj = ${nm}()` : k === 'js' ? `const obj = new ${nm}();` : k === 'cpp' ? `${nm} obj;` : k === 'rb' ? `obj = ${nm}.new` : `var obj = new ${nm}();`, 'symbol-class']); }
      if (n.kind === 'var' && /^Make /.test(n.title) && nm && !seen.has('v' + nm)) {
        seen.add('v' + nm);
        out.push([`Set ${nm}`, k === 'py' || k === 'rb' || k === 'lua' || k === 'go' || k === 'kt' || k === 'swift' ? `${nm} = value` : `${nm} = value;`, 'symbol-variable']);
        out.push([`Print ${nm}`, { js: `console.log(${nm});`, py: `print(${nm})`, c: `printf("%d\\n", ${nm});`, cpp: `std::cout << ${nm} << std::endl;`, cs: `Console.WriteLine(${nm});`, java: `System.out.println(${nm});`, go: `fmt.Println(${nm})`, rs: `println!("{:?}", ${nm});`, php: `echo ${nm};`, rb: `puts ${nm}`, lua: `print(${nm})`, kt: `println(${nm})`, swift: `print(${nm})`, dart: `print(${nm});` }[k] || `${nm}`, 'symbol-variable']);
      }
      if (n.kind === 'rule' && k === 'css' && !seen.has('r' + n.title)) { seen.add('r' + n.title); }
      if (n.body) walk(n.body);
    });
    walk(nodes);
    return out;
  }
  return { forLang, references };
})();
